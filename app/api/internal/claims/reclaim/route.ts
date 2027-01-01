// app/api/internal/claims/reclaim/route.ts
//
// Internal cron endpoint for CompartaClaim reconciliation. Protected by
// CRON_SECRET (x-cron-secret header, Authorization: Bearer, or ?secret= — same
// convention as app/api/internal/fx/sync/route.ts).
//
// Each run:
//   • resolves PENDING claims against chain state (activation after a Circle
//     timeout, or failure after the grace period)
//   • repairs missing bucket debit / wallet history for ACTIVE claims
//   • submits reclaims for expired claims so the USDC returns to the org and
//     the source bucket gets credited back
//   • advances rows whose chain state settled asynchronously
//
// Safe to run every few minutes; every step is idempotent.

import { NextResponse } from "next/server";

import { reconcileClaims } from "@/lib/claims/reclaim";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 60;

function verifyCronAuth(req: Request): boolean {
  const expected = process.env.CRON_SECRET;
  if (!expected) {
    console.error("[claims/reclaim] CRON_SECRET not configured — rejecting all calls");
    return false;
  }
  const url = new URL(req.url);
  const token =
    req.headers.get("x-cron-secret") ??
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ??
    url.searchParams.get("secret");
  if (!token) return false;
  let diff = expected.length ^ token.length;
  const len = Math.min(expected.length, token.length);
  for (let i = 0; i < len; i++) diff |= expected.charCodeAt(i) ^ token.charCodeAt(i);
  return diff === 0;
}

// In-process guard so overlapping cron hits don't double-submit reclaims
// (the row-level RECLAIMING lock is the real safety net; this just avoids
// wasted RPC work).
const globalForClaimsCron = globalThis as unknown as {
  claimsReconcileRunning?: boolean;
};

async function handle(req: Request) {
  if (!verifyCronAuth(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (globalForClaimsCron.claimsReconcileRunning) {
    return NextResponse.json({ ok: true, skipped: "already_running" });
  }
  globalForClaimsCron.claimsReconcileRunning = true;
  try {
    const stats = await reconcileClaims();
    console.log("[claims/reclaim] reconcile complete", stats);
    return NextResponse.json({ ok: true, stats });
  } catch (err) {
    console.error("[claims/reclaim] reconcile failed", err);
    return NextResponse.json({ error: "Reconciliation failed" }, { status: 500 });
  } finally {
    globalForClaimsCron.claimsReconcileRunning = false;
  }
}

export async function GET(req: Request) {
  return handle(req);
}

export async function POST(req: Request) {
  return handle(req);
}
