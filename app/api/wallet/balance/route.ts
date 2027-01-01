// app/api/wallet/balance/route.ts
//
// Returns the authenticated org's ledger bucket breakdown (Postgres, fast)
// alongside the live onchain USDC balance (Circle, source of truth) and the
// Unified Balance. These are intentionally separate numbers:
//
//   hybrid model C — buckets track the Arc PLAIN balance only; Unified
//   Balance is a separate pool outside the ledger.
//
// The response therefore also includes the reconciliation verdict
// (`drift`, `status`, `fundsLocation`) so the UI never has to guess whether
// a difference is benign (money parked in Unified Balance) or a real
// incident. The periodic reconciliation job
// (jobs/workers/reconciliation.worker.ts) repairs provable drifts and
// escalates the rest.
//
// Also includes the fiat valuation of the ledger total in the org's
// preferred currency (see lib/fx/valuation.ts). This is the endpoint the
// dashboard should prefer for a single "balance + fiat" call.

import { NextResponse } from "next/server";
import { requireApprovedOrg, UnauthenticatedError, KybNotApprovedError } from "@/lib/auth/kyb-gate";
import { readOrgReconciliation } from "@/lib/reconciliation/ledgerOnchain";
import { toDecimalString, toSignedDecimalString } from "@/lib/circle/amount";
import {
  valueUsdcInPreferredCurrency,
  type FiatValuationResult,
} from "@/lib/fx/valuation";

export async function GET() {
  try {
    const { orgId } = await requireApprovedOrg();

    // Registration-only chain probes: the exhaustive all-chain read is the
    // background sweep's job, not a request-path concern.
    const reconciliation = await readOrgReconciliation(orgId, {
      includeAllDepositChains: false,
    });
    if (!reconciliation.walletId) {
      return NextResponse.json(
        { error: "No wallet provisioned for this organization" },
        { status: 404 }
      );
    }

    const ledgerTotal = reconciliation.activeLedgerTotal;
    const bucketBalances = reconciliation.buckets
      .filter((b) => !b.archived)
      .map((b) => ({
        id: b.id,
        name: b.name,
        type: b.type,
        balance: toSignedDecimalString(b.balance),
      }));

    const fiatVal = await valueUsdcInPreferredCurrency({
      orgId,
      usdcMicroAmount: ledgerTotal,
    });
    const fiat: FiatValuationResult = fiatVal;

    const asStr = (v: bigint | null) => (v === null ? null : toDecimalString(v));

    return NextResponse.json({
      wallet: {
        arcAddress: reconciliation.walletAddress,
        chain: reconciliation.settlementChain,
      },
      onchainUsdcBalance: asStr(reconciliation.arcPlain),
      unifiedBalanceUsdc: asStr(reconciliation.unifiedConfirmed),
      unifiedPendingUsdc: asStr(reconciliation.unifiedPending),
      totalControlledUsdc: asStr(reconciliation.totalControlled),
      ledgerTotalUsdc: toSignedDecimalString(ledgerTotal),
      buckets: bucketBalances,
      usdc: { amount: toSignedDecimalString(ledgerTotal) },
      fiat,
      reconciliation: {
        status: reconciliation.status,
        fundsLocation: reconciliation.fundsLocation,
        driftUsdc:
          reconciliation.drift === null
            ? null
            : toSignedDecimalString(reconciliation.drift),
        complete: reconciliation.complete,
        errors: reconciliation.errors,
        fingerprint: reconciliation.fingerprint,
        observedAt: reconciliation.observedAt,
      },
    });
  } catch (err) {
    if (err instanceof UnauthenticatedError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (err instanceof KybNotApprovedError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    console.error("[wallet/balance] failed", err);
    return NextResponse.json({ error: "Failed to fetch balance" }, { status: 500 });
  }
}
