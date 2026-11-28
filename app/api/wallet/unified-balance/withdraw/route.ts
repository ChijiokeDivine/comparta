// app/api/wallet/unified-balance/withdraw/route.ts
//
// Withdraw USDC from Circle Gateway's Unified Balance back onto Arc,
// crediting the selected buckets. Body:
//   {
//     amount: "50.00",
//     allocations: [{ ledgerAccountId, amount }, ...]  // must sum to amount
//   }
//
// Settlement chain is always the org wallet's own chain — no chain picker.

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireApprovedOrg, UnauthenticatedError, KybNotApprovedError } from "@/lib/auth/kyb-gate";
import {
  withdrawUnifiedBalanceToBuckets,
  WithdrawUnifiedError,
} from "@/lib/transfers/withdrawUnifiedBalance";
import {
  checkAndReserveIdempotencyKey,
  completeIdempotencyKey,
  failIdempotencyKey,
  hashRequestBody,
  DuplicateRequestError,
} from "@/lib/transfers/idempotency";

const ENDPOINT = "POST /api/wallet/unified-balance/withdraw";

const withdrawSchema = z.object({
  amount: z.string().min(1),
  allocations: z
    .array(
      z.object({
        ledgerAccountId: z.string().min(1),
        amount: z.string().min(1),
      })
    )
    .min(1),
});

const ERROR_STATUS: Record<string, number> = {
  INVALID_AMOUNT: 422,
  INVALID_ALLOCATION: 422,
  INSUFFICIENT_UNIFIED: 422,
  UNSUPPORTED_CHAIN: 422,
  NO_WALLET: 404,
  ALREADY_IN_FLIGHT: 409,
  PROVIDER_ERROR: 502,
};

export async function POST(req: Request) {
  let ctx: { orgId: string } | undefined;
  let idempotencyKey: string | undefined;

  try {
    ctx = await requireApprovedOrg();

    idempotencyKey = req.headers.get("idempotency-key") ?? undefined;
    if (!idempotencyKey) {
      return NextResponse.json(
        { error: "Missing required Idempotency-Key header." },
        { status: 400 }
      );
    }

    const body = await req.json().catch(() => null);
    const parsed = withdrawSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            "Invalid request. Provide amount and allocations[] (bucket + amount) that sum to amount.",
          issues: parsed.error.flatten(),
        },
        { status: 400 }
      );
    }

    const requestHash = hashRequestBody(parsed.data);
    const replay = await checkAndReserveIdempotencyKey(ctx.orgId, ENDPOINT, idempotencyKey, requestHash);
    if (replay) {
      return NextResponse.json(replay.responseBody, { status: replay.responseStatus });
    }

    const result = await withdrawUnifiedBalanceToBuckets({
      orgId: ctx.orgId,
      amount: parsed.data.amount,
      allocations: parsed.data.allocations,
      idempotencyKey,
    });

    const responseBody = {
      withdraw: result.withdraw,
      credited: result.credited,
    };
    await completeIdempotencyKey(ctx.orgId, ENDPOINT, idempotencyKey, responseBody, 200);
    return NextResponse.json(responseBody);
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
    if (err instanceof WithdrawUnifiedError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: ERROR_STATUS[err.code] ?? 400 }
      );
    }
    console.error("[wallet/unified-balance/withdraw] failed", err);
    return NextResponse.json({ error: "Failed to withdraw from Unified Balance" }, { status: 500 });
  }
}
