// app/api/agent-wallet/policy/route.ts
//
// Sets an agent's spending policy on the deployed CompartaAgentWallet.
// Only the contract owner (the org's Circle wallet) can call these methods;
// setAgentPolicy() verifies that before submitting anything.

import { NextResponse } from "next/server";
import { z } from "zod";

import { AgentWalletError, ensureAgentWalletForOrg, setAgentPolicy } from "@/lib/agentWallet";
import { KybNotApprovedError, UnauthenticatedError, requireApprovedOrg } from "@/lib/auth/kyb-gate";
import { prisma } from "@/lib/db/prisma";
import {
  DuplicateRequestError,
  checkAndReserveIdempotencyKey,
  completeIdempotencyKey,
  failIdempotencyKey,
  hashRequestBody,
} from "@/lib/transfers/idempotency";

const ENDPOINT = "POST /api/agent-wallet/policy";

const policySchema = z.object({
  perTxLimit: z.string().min(1),
  windows: z
    .array(
      z.object({
        period: z.number().int(),
        limit: z.string().min(1),
      })
    )
    .min(1)
    .max(4),
  expiresAt: z.number().int().nonnegative().nullable().optional(),
  restrictRecipients: z.boolean(),
  instructions: z.string().max(1024).optional(),
  allowedRecipients: z.array(z.string()).optional(),
  active: z.boolean().optional(),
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
    const parsed = policySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request. Provide perTxLimit and 1-4 windows.", issues: parsed.error.flatten() },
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
      select: { address: true, agentAddress: true },
    });
    if (!agentWallet) {
      const errBody = { error: "This organization has no agent wallet yet." };
      await completeIdempotencyKey(ctx.orgId, ENDPOINT, idempotencyKey, errBody, 409);
      return NextResponse.json(errBody, { status: 409 });
    }

    // The agent address is internal: provision the Circle-managed signer on
    // demand and never ask the client for it.
    const agentAddress =
      agentWallet.agentAddress ?? (await ensureAgentWalletForOrg(ctx.orgId));

    const result = await setAgentPolicy({
      wallet,
      agentWalletAddress: agentWallet.address,
      agentAddress,
      policy: parsed.data,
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

    console.error("[agent-wallet/policy] failed", err);
    return NextResponse.json({ error: "Failed to set the agent policy." }, { status: 500 });
  }
}
