// app/api/wallet/reconciliation/route.ts
//
// GET  — full ledger-vs-custody position for the authenticated org:
//        every bucket, live Arc plain, Unified Balance (confirmed/pending),
//        other registered chains, the resulting drift, and whether the
//        money is provably still under Comparta's control.
// POST — apply an append-only ADJUSTMENT that realigns the ledger with
//        custody. Either pass explicit `allocations` (operator decision) or
//        `auto: true` to let the deterministic policy choose. A repair is
//        refused when the state changed since the read (expectedFingerprint),
//        or when the money looks genuinely missing (unless
//        allowMissingFunds is explicitly set).
//
// Authorization: GET is available to any member (viewing is the default),
// POST requires OWNER/ADMIN (it mutates bucket balances).

import { NextResponse } from "next/server";
import { z } from "zod";
import {
  requireApprovedOrg,
  UnauthenticatedError,
  KybNotApprovedError,
} from "@/lib/auth/kyb-gate";
import { assertCanManageBucket, BucketPermissionError } from "@/lib/auth/canManageBucket";
import { toDecimalString, toSignedDecimalString, toSmallestUnit } from "@/lib/circle/amount";
import { readOrgReconciliation, type OrgReconciliation } from "@/lib/reconciliation/ledgerOnchain";
import {
  applyReconciliationRepair,
  ReconciliationRepairError,
} from "@/lib/reconciliation/repair";

const postSchema = z
  .object({
    expectedFingerprint: z.string().min(1),
    reason: z.string().min(1).max(500),
    auto: z.boolean().optional(),
    allowMissingFunds: z.boolean().optional(),
    repairKey: z.string().min(1).max(200).optional(),
    allocations: z
      .array(
        z.object({
          ledgerAccountId: z.string().min(1),
          amount: z.string().min(1),
        })
      )
      .min(1)
      .optional(),
  })
  .refine((v) => v.auto === true || (v.allocations?.length ?? 0) > 0, {
    message: "Provide allocations, or set auto: true.",
  });

function serialize(result: OrgReconciliation) {
  const asStr = (v: bigint | null) => (v === null ? null : toDecimalString(v));
  return {
    orgId: result.orgId,
    walletId: result.walletId,
    walletAddress: result.walletAddress,
    settlementChain: result.settlementChain,
    defaultLedgerAccountId: result.defaultLedgerAccountId,
    ledgerTotalUsdc: toSignedDecimalString(result.ledgerTotal),
    activeLedgerTotalUsdc: toSignedDecimalString(result.activeLedgerTotal),
    buckets: result.buckets.map((b) => ({
      id: b.id,
      name: b.name,
      type: b.type,
      archived: b.archived,
      balanceUsdc: toSignedDecimalString(b.balance),
    })),
    arcPlainUsdc: asStr(result.arcPlain),
    unifiedConfirmedUsdc: asStr(result.unifiedConfirmed),
    unifiedPendingUsdc: asStr(result.unifiedPending),
    otherChainPlain: result.otherChainPlain.map((c) => ({
      chain: c.chain,
      balanceUsdc: asStr(c.balance),
      error: c.error,
    })),
    totalControlledUsdc: asStr(result.totalControlled),
    driftUsdc: result.drift === null ? null : toSignedDecimalString(result.drift),
    // drift > 0 => the ledger overstates Arc (needs a debit); < 0 => Arc has
    // unbooked money (needs a credit).
    driftDirection:
      result.drift === null ? null : result.drift > 0n ? "ledger_ahead" : result.drift < 0n ? "onchain_ahead" : "balanced",
    status: result.status,
    fundsLocation: result.fundsLocation,
    complete: result.complete,
    errors: result.errors,
    fingerprint: result.fingerprint,
    observedAt: result.observedAt,
  };
}

export async function GET() {
  try {
    const { orgId } = await requireApprovedOrg();
    const result = await readOrgReconciliation(orgId);
    return NextResponse.json(serialize(result));
  } catch (err) {
    if (err instanceof UnauthenticatedError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (err instanceof KybNotApprovedError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    console.error("[wallet/reconciliation] GET failed", err);
    return NextResponse.json({ error: "Failed to read reconciliation" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const auth = await requireApprovedOrg();

    const body = postSchema.safeParse(await req.json().catch(() => null));
    if (!body.success) {
      return NextResponse.json(
        { error: "Invalid request", details: body.error.flatten() },
        { status: 400 }
      );
    }

    assertCanManageBucket(auth, body.data.allocations?.[0]?.ledgerAccountId);

    const allocations = body.data.allocations?.map((a) => ({
      ledgerAccountId: a.ledgerAccountId,
      amount: toSmallestUnit(a.amount),
    }));

    const result = await applyReconciliationRepair({
      orgId: auth.orgId,
      expectedFingerprint: body.data.expectedFingerprint,
      allocations,
      allowMissingFunds: body.data.allowMissingFunds,
      repairKey: body.data.repairKey,
      reason: body.data.reason,
    });

    const after = await readOrgReconciliation(auth.orgId);
    return NextResponse.json({ ...result, reconciliation: serialize(after) });
  } catch (err) {
    if (err instanceof UnauthenticatedError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (err instanceof KybNotApprovedError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    if (err instanceof BucketPermissionError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    if (err instanceof ReconciliationRepairError) {
      const status =
        err.code === "STALE_STATE"
          ? 409
          : err.code === "NOTHING_TO_DO"
            ? 409
            : err.code === "INCOMPLETE_READ" || err.code === "MISSING_FUNDS"
              ? 422
              : 400;
      return NextResponse.json({ error: err.message, code: err.code }, { status });
    }
    if (err instanceof Error && err.message.includes("toSmallestUnit")) {
      return NextResponse.json({ error: "Invalid USDC amount." }, { status: 400 });
    }
    console.error("[wallet/reconciliation] POST failed", err);
    return NextResponse.json({ error: "Failed to apply repair" }, { status: 500 });
  }
}
