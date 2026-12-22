// app/api/agent-wallet/pause/route.ts
//
// Pauses or resumes the vault. Pausing stops agent payments but never owner
// withdrawals. The org's Circle wallet is the vault owner, so it can submit
// both pause() and unpause(); a guardian can only pause directly on-chain.

import { NextResponse } from "next/server";
import { z } from "zod";

import { AgentWalletError, setAgentWalletPaused } from "@/lib/agentWallet";
import { KybNotApprovedError, UnauthenticatedError, requireApprovedOrg } from "@/lib/auth/kyb-gate";
import { prisma } from "@/lib/db/prisma";
import {
  DuplicateRequestError,
  checkAndReserveIdempotencyKey,
  completeIdempotencyKey,
  failIdempotencyKey,
  hashRequestBody,
} from "@/lib/transfers/idempotency";

const ENDPOINT = "POST /api/agent-wallet/pause";

const pauseSchema = z.object({
  paused: z.boolean(),
});

export async function POST(req: Request) {
  let ctx: { orgId: string } | undefined;
  let idempotencyKey: string | undefined;

  try {
    ctx = await requireApprovedOrg();

    idempotencyKey = req.headers.get("idempotency-key") ?? undefined;
    if (!idempotencyKey) {
      return NextResponse.json({ error: "Missing required Idempotency-Key header." }, { status: 400 });
    }

    const body = await req.json().catch(() => null);
    const parsed = pauseSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request. Provide paused as true or false.", issues: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const replay = await checkAndReserveIdempotencyKey(
      ctx.orgId,
      ENDPOINT,
      idempotencyKey,
      hashRequestBody(parsed.data)
    );
    if (replay) {
      return NextResponse.json(replay.responseBody, { status: replay.responseStatus });
    }

    const wallet = await prisma.wallet.findFirst({ where: { orgId: ctx.orgId } });
    if (!wallet) {
      const errBody = { error: "No wallet provisioned for this organization." };
      await completeIdempotencyKey(ctx.orgId, ENDPOINT, idempotencyKey, errBody, 404);
      return NextResponse.json(errBody, { status: 404 });
    }

    const agentWallet = await prisma.agentWallet.findUnique({
      where: { orgId: ctx.orgId },
      select: { address: true },
    });
    if (!agentWallet) {
      const errBody = { error: "This organization has no agent wallet yet." };
      await completeIdempotencyKey(ctx.orgId, ENDPOINT, idempotencyKey, errBody, 409);
      return NextResponse.json(errBody, { status: 409 });
    }

    const result = await setAgentWalletPaused({
      wallet,
      agentWalletAddress: agentWallet.address,
      paused: parsed.data.paused,
      idempotencyKey,
    });

    await completeIdempotencyKey(ctx.orgId, ENDPOINT, idempotencyKey, result, 200);
    return NextResponse.json(result);
  } catch (err) {
    if (ctx && idempotencyKey) {
      await failIdempotencyKey(ctx.orgId, ENDPOINT, idempotencyKey);
    }

    if (err instanceof UnauthenticatedError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (err instanceof KybNotApprovedError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    if (err instanceof DuplicateRequestError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    if (err instanceof AgentWalletError) {
      const status =
        err.code === "NOT_CONFIGURED"
          ? 503
          : err.code === "NOT_OWNER"
            ? 409
            : err.code === "PROVIDER_ERROR"
              ? 502
              : 400;
      return NextResponse.json({ error: err.message, code: err.code }, { status });
    }

    console.error("[agent-wallet/pause] failed", err);
    return NextResponse.json({ error: "Failed to update the vault status." }, { status: 500 });
  }
}
