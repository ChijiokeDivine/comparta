// app/api/agent-wallet/guardian/route.ts
//
// Sets or clears the vault's guardian. Only the contract owner (the org's
// Circle wallet) can call setGuardian; the guardian can only pause the vault.

import { NextResponse } from "next/server";
import { z } from "zod";

import { AgentWalletError, setAgentGuardian } from "@/lib/agentWallet";
import { KybNotApprovedError, UnauthenticatedError, requireApprovedOrg } from "@/lib/auth/kyb-gate";
import { prisma } from "@/lib/db/prisma";
import {
  DuplicateRequestError,
  checkAndReserveIdempotencyKey,
  completeIdempotencyKey,
  failIdempotencyKey,
  hashRequestBody,
} from "@/lib/transfers/idempotency";

const ENDPOINT = "POST /api/agent-wallet/guardian";

const guardianSchema = z.object({
  // Address to set, or null / "" to clear the guardian.
  guardian: z.string().trim().nullable(),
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
    const parsed = guardianSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request. Provide a guardian address or null.", issues: parsed.error.flatten() },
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

    const result = await setAgentGuardian({
      wallet,
      agentWalletAddress: agentWallet.address,
      guardian: parsed.data.guardian ? parsed.data.guardian : null,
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

    console.error("[agent-wallet/guardian] failed", err);
    return NextResponse.json({ error: "Failed to update the guardian." }, { status: 500 });
  }
}
