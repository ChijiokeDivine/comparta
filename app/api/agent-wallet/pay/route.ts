// app/api/agent-wallet/pay/route.ts
//
// Agent-facing spend endpoints. Authenticated with the org's agent bearer
// token (see lib/agentWalletAuth.ts), not a user session. The backend signs
// `pay(to, amount, ref)` with the vault's Circle-managed agent wallet, so the
// agent never handles a private key. Limits and the recipient allowlist are
// enforced by the contract itself.
//
// GET returns the current vault + agent spending state (including remaining
// allowance and instructions) so a runtime can check before attempting a pay.

import { NextResponse } from "next/server";
import { z } from "zod";

import { AgentWalletError, getAgentSpendState, payFromAgentWallet } from "@/lib/agentWallet";
import { AgentAuthError, authenticateAgentRequest } from "@/lib/agentWalletAuth";
import {
  DuplicateRequestError,
  checkAndReserveIdempotencyKey,
  completeIdempotencyKey,
  failIdempotencyKey,
  hashRequestBody,
} from "@/lib/transfers/idempotency";

const ENDPOINT = "POST /api/agent-wallet/pay";

const paySchema = z.object({
  to: z.string().min(1),
  amount: z.string().min(1),
  ref: z.string().max(512).optional(),
});

export async function GET(req: Request) {
  try {
    const auth = await authenticateAgentRequest(req);
    const state = await getAgentSpendState(auth.orgId);
    return NextResponse.json(state);
  } catch (err) {
    if (err instanceof AgentAuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    if (err instanceof AgentWalletError) {
      const status =
        err.code === "NOT_CONFIGURED"
          ? 503
          : err.code === "PROVIDER_ERROR"
            ? 502
            : err.code === "NO_WALLET"
              ? 409
              : 400;
      return NextResponse.json({ error: err.message, code: err.code }, { status });
    }

    console.error("[agent-wallet/pay] GET failed", err);
    return NextResponse.json({ error: "Failed to read the agent wallet state." }, { status: 500 });
  }
}

export async function POST(req: Request) {
  let orgId: string | undefined;
  let idempotencyKey: string | undefined;

  try {
    const auth = await authenticateAgentRequest(req);
    orgId = auth.orgId;

    idempotencyKey = req.headers.get("idempotency-key") ?? undefined;
    if (!idempotencyKey) {
      return NextResponse.json(
        { error: "Missing required Idempotency-Key header." },
        { status: 400 }
      );
    }

    const body = await req.json().catch(() => null);
    const parsed = paySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request. Provide to and amount.", issues: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const replay = await checkAndReserveIdempotencyKey(
      orgId,
      ENDPOINT,
      idempotencyKey,
      hashRequestBody(parsed.data)
    );
    if (replay) {
      return NextResponse.json(replay.responseBody, { status: replay.responseStatus });
    }

    const result = await payFromAgentWallet({
      orgId,
      to: parsed.data.to,
      amount: parsed.data.amount,
      ref: parsed.data.ref,
      idempotencyKey,
    });

    await completeIdempotencyKey(orgId, ENDPOINT, idempotencyKey, result, 200);
    return NextResponse.json(result);
  } catch (err) {
    if (orgId && idempotencyKey) {
      await failIdempotencyKey(orgId, ENDPOINT, idempotencyKey);
    }

    if (err instanceof AgentAuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    if (err instanceof DuplicateRequestError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    if (err instanceof AgentWalletError) {
      const status =
        err.code === "NOT_CONFIGURED"
          ? 503
          : err.code === "PROVIDER_ERROR"
            ? 502
            : err.code === "LIMIT_EXCEEDED" || err.code === "AGENT_BLOCKED"
              ? 422
              : err.code === "NO_WALLET"
                ? 409
                : 400;
      return NextResponse.json({ error: err.message, code: err.code }, { status });
    }

    console.error("[agent-wallet/pay] failed", err);
    return NextResponse.json({ error: "Failed to pay from the agent wallet." }, { status: 500 });
  }
}
