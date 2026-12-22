// app/api/agent-wallet/withdraw/route.ts
//
// Owner withdrawal from the deployed CompartaAgentWallet back to the org's
// Circle wallet. The org wallet is the vault owner, submits the transaction,
// and the selected ledger bucket is credited only after `withdraw` reaches
// COMPLETE (see lib/agentWallet.ts). Withdrawals work even while paused.

import { NextResponse } from "next/server";
import { z } from "zod";

import {
  AgentWalletError,
  getAgentWalletForOrg,
  withdrawFromAgentWallet,
} from "@/lib/agentWallet";
import { KybNotApprovedError, UnauthenticatedError, requireApprovedOrg } from "@/lib/auth/kyb-gate";
import { prisma } from "@/lib/db/prisma";
import {
  DuplicateRequestError,
  checkAndReserveIdempotencyKey,
  completeIdempotencyKey,
  failIdempotencyKey,
  hashRequestBody,
} from "@/lib/transfers/idempotency";

const ENDPOINT = "POST /api/agent-wallet/withdraw";

const withdrawSchema = z.object({
  ledgerAccountId: z.string().min(1),
  amount: z.string().min(1),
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
    const parsed = withdrawSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request. Provide ledgerAccountId and amount.", issues: parsed.error.flatten() },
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

    const agentWalletAddress = await getAgentWalletForOrg(ctx.orgId);
    if (!agentWalletAddress) {
      const errBody = { error: "This organization has no agent wallet yet." };
      await completeIdempotencyKey(ctx.orgId, ENDPOINT, idempotencyKey, errBody, 409);
      return NextResponse.json(errBody, { status: 409 });
    }

    const result = await withdrawFromAgentWallet({
      orgId: ctx.orgId,
      wallet,
      agentWalletAddress,
      ledgerAccountId: parsed.data.ledgerAccountId,
      amount: parsed.data.amount,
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
            : err.code === "INSUFFICIENT_ONCHAIN"
              ? 422
              : err.code === "PROVIDER_ERROR" || err.code === "LEDGER_FAILED"
                ? 502
                : 400;
      return NextResponse.json({ error: err.message, code: err.code }, { status });
    }

    console.error("[agent-wallet/withdraw] failed", err);
    return NextResponse.json({ error: "Failed to withdraw from the agent wallet." }, { status: 500 });
  }
}
