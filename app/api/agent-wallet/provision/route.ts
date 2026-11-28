// app/api/agent-wallet/provision/route.ts
//
// Creates this organization's CompartaAgentWallet through the factory. The
// org's own Circle wallet submits the transaction, becomes the vault owner,
// and pays the deployment gas.

import { NextResponse } from "next/server";

import { AgentWalletError, provisionAgentWallet } from "@/lib/agentWallet";
import { KybNotApprovedError, UnauthenticatedError, requireApprovedOrg } from "@/lib/auth/kyb-gate";
import { prisma } from "@/lib/db/prisma";
import {
  DuplicateRequestError,
  checkAndReserveIdempotencyKey,
  completeIdempotencyKey,
  failIdempotencyKey,
  hashRequestBody,
} from "@/lib/transfers/idempotency";

const ENDPOINT = "POST /api/agent-wallet/provision";

export async function POST(req: Request) {
  let ctx: { orgId: string } | undefined;
  let idempotencyKey: string | undefined;

  try {
    ctx = await requireApprovedOrg();

    idempotencyKey = req.headers.get("idempotency-key") ?? undefined;
    if (!idempotencyKey) {
      return NextResponse.json({ error: "Missing required Idempotency-Key header." }, { status: 400 });
    }

    const replay = await checkAndReserveIdempotencyKey(
      ctx.orgId,
      ENDPOINT,
      idempotencyKey,
      hashRequestBody({})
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

    const result = await provisionAgentWallet({ orgId: ctx.orgId, wallet });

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
        err.code === "NOT_CONFIGURED" ? 503 : err.code === "PROVIDER_ERROR" ? 502 : 400;
      return NextResponse.json({ error: err.message, code: err.code }, { status });
    }

    console.error("[agent-wallet/provision] failed", err);
    return NextResponse.json({ error: "Failed to create the agent wallet." }, { status: 500 });
  }
}
