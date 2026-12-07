// jobs/workers/reconciliation.worker.ts
//
// Three independent checks run on every sweep, because they catch
// different classes of bug:
//
//   1. SNAPSHOT vs HISTORY (lib/ledger/engine.ts#reconcileOrg)
//      Catches a bug INSIDE the ledger engine (denormalized balanceAfter
//      drifting from the sum of entries). Pure Postgres, no external calls.
//
//   2. CONFIRMED-BUT-UNBOOKED (lib/reconciliation/repair.ts#
//      reconcileConfirmedOnchainBookings)
//      Catches "Circle settled it but our webhook/confirm step died before
//      the ledger entry landed." Idempotent, additive, Arc-only.
//
//   3. LEDGER vs LIVE CUSTODY (lib/reconciliation/ledgerOnchain.ts)
//      The check the original sweep was missing entirely. Compares Σ buckets
//      with the live Arc balance AND gathers Unified Balance / other-chain
//      context so a mismatch can be classified. A drift that is provably
//      parked outside Arc (Unified Balance, another chain) is automatically
//      reclassified by writing an append-only ADJUSTMENT. Anything that
//      looks genuinely lost is escalated, never written off.
//
// Run this file with a long-lived Node process (e.g. `tsx jobs/workers/reconciliation.worker.ts`),
// separate from the Next.js server. Enqueue a run on a schedule via
// QUEUE_NAMES.RECONCILIATION (a BullMQ repeatable job) or an external cron
// hitting a protected internal endpoint that calls runReconciliationSweep().

import { Worker } from "bullmq";
import { getRedisConnection, QUEUE_NAMES } from "@/jobs/queue";
import { prisma } from "@/lib/db/prisma";
import { reconcileOrg } from "@/lib/ledger/engine";
import { reconcileOrgLedgerToOnchain } from "@/lib/reconciliation/repair";

export interface ReconciliationSweepResult {
  orgsChecked: number;
  /** Ledger engine snapshot/history mismatches. */
  mismatches: { orgId: string; ledgerAccountId: string }[];
  /** Confirmed txs that were missing a ledger entry (and were just booked). */
  booked: { orgId: string; count: number }[];
  /** Ledger-vs-custody drifts, split by whether the sweep healed them. */
  repaired: {
    orgId: string;
    direction: "DEBIT" | "CREDIT";
    amount: string;
    reason: string;
  }[];
  /** Drifts the sweep refused to touch and escalated for a human. */
  escalated: {
    orgId: string;
    status: string;
    fundsLocation: string;
    ledgerTotal: string;
    arcPlain: string | null;
    drift: string | null;
    errors: string[];
  }[];
}

export async function runReconciliationSweep(): Promise<ReconciliationSweepResult> {
  const orgs = await prisma.organization.findMany({ select: { id: true } });
  const result: ReconciliationSweepResult = {
    orgsChecked: orgs.length,
    mismatches: [],
    booked: [],
    repaired: [],
    escalated: [],
  };

  for (const org of orgs) {
    // 1. Snapshot/history integrity.
    const results = await reconcileOrg(org.id);
    for (const r of results) {
      if (!r.matches) {
        result.mismatches.push({ orgId: org.id, ledgerAccountId: r.ledgerAccountId });
        console.error(
          `[reconciliation] MISMATCH org=${org.id} account=${r.ledgerAccountId} ` +
            `snapshot=${r.snapshotBalance} computed=${r.computedBalance}`
        );
      }
    }

    // 2 + 3. Book confirmed txs, then compare against live custody.
    try {
      const outcome = await reconcileOrgLedgerToOnchain(org.id, { autoRepair: true });
      if (outcome.booking.booked.length) {
        result.booked.push({ orgId: org.id, count: outcome.booking.booked.length });
      }
      if (outcome.repaired) {
        result.repaired.push({
          orgId: org.id,
          direction: outcome.repaired.plan.direction,
          amount: outcome.repaired.plan.total.toString(),
          reason: outcome.repaired.plan.reason,
        });
      }
      if (outcome.escalated) {
        result.escalated.push({
          orgId: org.id,
          status: outcome.reconciliation.status,
          fundsLocation: outcome.reconciliation.fundsLocation,
          ledgerTotal: outcome.reconciliation.ledgerTotal.toString(),
          arcPlain:
            outcome.reconciliation.arcPlain === null
              ? null
              : outcome.reconciliation.arcPlain.toString(),
          drift:
            outcome.reconciliation.drift === null
              ? null
              : outcome.reconciliation.drift.toString(),
          errors: outcome.reconciliation.errors,
        });
      }
    } catch (err) {
      // One org's external read failing must never abort the whole sweep.
      console.error(`[reconciliation] custody check failed for org ${org.id}`, err);
    }
  }

  return result;
}

// Only start the worker loop when this file is run directly (not when
// imported for its runReconciliationSweep export, e.g. from an API route).
if (require.main === module) {
  const worker = new Worker(
    QUEUE_NAMES.RECONCILIATION,
    async () => runReconciliationSweep(),
    { connection: getRedisConnection() }
  );

  worker.on("completed", (job, result) => {
    console.log(`[reconciliation] sweep complete`, result);
  });
  worker.on("failed", (job, err) => {
    console.error(`[reconciliation] sweep failed`, err);
  });

  console.log("[reconciliation] worker started, listening for jobs...");
}
