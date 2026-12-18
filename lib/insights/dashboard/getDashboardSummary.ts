// lib/insights/dashboard/getDashboardSummary.ts
//
// Single read-model composer for the authenticated dashboard (Tier 0 of
// the frontend build). Reuses existing, already-battle-tested helpers
// rather than re-deriving balances:
//   - lib/buckets/service.ts#listBucketsWithBalances for per-bucket balances
// and adds the handful of dashboard-only aggregations (30d inflow/outflow,
// pending approvals, recent activity) directly against Prisma, scoped by
// orgId exactly the way lib/insights/dashboard/queries.ts does for its own
// aggregations.
//
// Everything here is read-only. Money amounts are returned as decimal
// strings (see lib/circle/amount.ts) - never floats.

import { prisma } from "@/lib/db/prisma";
import { toDecimalString, toSmallestUnit } from "@/lib/circle/amount";
import { listBucketsWithBalances, type BucketSummary } from "@/lib/buckets/service";
import { valueUsdcInPreferredCurrency } from "@/lib/fx/valuation";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface DashboardKpis {
  liquidBalance: string; // decimal string - sum of non-archived bucket balances
  totalBalance: string; // same as liquidBalance (savings/yield is dormant)
  inflow30d: string;
  outflow30d: string;
  pendingPayrollApprovals: number;
  overdueInvoices: number;
}

export interface ActivityItem {
  id: string;
  kind:
    | "onchain_in"
    | "onchain_out"
    | "invoice_event"
    | "payroll_run"
    | "payment_link_payment"
    | "savings_execution"
    | "allocation_execution";
  title: string;
  subtitle: string;
  amount: string | null; // decimal string, or null for non-monetary events
  status: string;
  createdAt: string; // ISO
}

export interface DashboardFiat {
  currency: string;
  supported: boolean;
  amount: string | null;
  rate: string | null;
  rateUpdatedAt: string | null;
  rateStatus: "fresh" | "stale" | "unavailable";
  symbol: string | null;
  currencyName: string | null;
}

export interface UpcomingItem {
  id: string;
  kind: "payroll_schedule" | "recurring_transfer";
  title: string;
  subtitle: string;
  amount: string | null; // decimal string
  nextAt: string; // ISO
  href: string;
}

function freqLabel(f: string): string {
  switch (f) {
    case "DAILY": return "Daily";
    case "WEEKLY": return "Weekly";
    case "BIWEEKLY": return "Biweekly";
    case "MONTHLY": return "Monthly";
    default: return f;
  }
}
export interface CashFlowMonth {
  month: string; // YYYY-MM
  label: string; // short month label, e.g. "Jan"
  inflow: string; // decimal string
  outflow: string; // decimal string
}

export interface DashboardCashFlow {
  months: CashFlowMonth[]; // last 12 months, oldest first
  totalInflow: string;
  totalOutflow: string;
  priorTotalInflow: string;
  priorTotalOutflow: string;
}

export interface DashboardSummary {
  kpis: DashboardKpis;
  buckets: BucketSummary[];
  activity: ActivityItem[];
  upcoming: UpcomingItem[];
  cashFlow: DashboardCashFlow;
  fiat: DashboardFiat;
}

export async function getDashboardSummary(orgId: string): Promise<DashboardSummary> {
  const now = new Date();
  const thirtyDaysAgo = new Date(now.getTime() - 30 * MS_PER_DAY);
  // Start of the month 23 months ago: 12 months of current-period history plus
  // the 12 months before it for the "last period" comparison.
  const cashFlowWindowStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 23, 1)
  );

  const [
    buckets,
    inflowAgg,
    outflowAgg,
    pendingPayrollApprovals,
    overdueInvoices,
    recentOnchain,
    recentInvoiceEvents,
    recentPayrollRuns,
    recentPaymentLinkPayments,
    activePayrollSchedules,
    activeRecurringTransfers,
    cashFlowTransactions,
  ] = await Promise.all([
    listBucketsWithBalances(orgId, { includeSparkline: false }),
    prisma.onchainTransaction.aggregate({
      where: { wallet: { orgId }, direction: "IN", status: "CONFIRMED", createdAt: { gte: thirtyDaysAgo } },
      _sum: { amount: true },
    }),
    prisma.onchainTransaction.aggregate({
      where: { wallet: { orgId }, direction: "OUT", status: "CONFIRMED", createdAt: { gte: thirtyDaysAgo } },
      _sum: { amount: true },
    }),
    prisma.payrollRun.count({ where: { orgId, status: "PENDING_APPROVAL" } }),
    prisma.invoice.count({ where: { orgId, status: "OVERDUE" } }),
    prisma.onchainTransaction.findMany({
      where: { wallet: { orgId } },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: {
        id: true,
        direction: true,
        amount: true,
        counterpartyAddress: true,
        status: true,
        createdAt: true,
      },
    }),
    prisma.invoiceEvent.findMany({
      where: { invoice: { orgId } },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: {
        id: true,
        eventType: true,
        createdAt: true,
        invoice: { select: { id: true, recipientIdentifier: true, total: true } },
      },
    }),
    prisma.payrollRun.findMany({
      where: { orgId },
      orderBy: { updatedAt: "desc" },
      take: 10,
      select: { id: true, status: true, totalAmount: true, updatedAt: true },
    }),
    prisma.paymentLinkPayment.findMany({
      where: { paymentLink: { orgId } },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: {
        id: true,
        payerIdentifier: true,
        amountPaid: true,
        amountExpected: true,
        status: true,
        createdAt: true,
        paymentLink: { select: { description: true, slug: true } },
      },
    }),
    prisma.payrollSchedule.findMany({
      where: { orgId, active: true },
      select: {
        id: true,
        name: true,
        frequency: true,
        nextRunDate: true,
        sourceLedgerAccount: { select: { name: true } },
      },
      orderBy: { nextRunDate: "asc" },
      take: 10,
    }),
    prisma.recurringTransfer.findMany({
      where: { orgId, status: "ACTIVE" },
      select: {
        id: true,
        name: true,
        amount: true,
        frequency: true,
        nextExecutionDate: true,
        destinationIdentifier: true,
        destinationLedgerAccount: { select: { name: true } },
        sourceLedgerAccount: { select: { name: true } },
      },
      orderBy: { nextExecutionDate: "asc" },
      take: 10,
    }),
    prisma.onchainTransaction.findMany({
      where: {
        wallet: { orgId },
        status: "CONFIRMED",
        createdAt: { gte: cashFlowWindowStart },
      },
      select: { amount: true, direction: true, createdAt: true },
    }),
  ]);

  // ── balances ─────────────────────────────────────────────────────────
  // listBucketsWithBalances already returns exact decimal strings (see
  // lib/buckets/service.ts) - convert back through toSmallestUnit rather
  // than Number()/parseFloat() so we never lose precision on cents.
  const liquidBalance = buckets.reduce((sum, b) => sum + toSmallestUnit(b.balance), 0n);

  const kpis: DashboardKpis = {
    liquidBalance: toDecimalString(liquidBalance),
    totalBalance: toDecimalString(liquidBalance),
    inflow30d: toDecimalString(inflowAgg._sum.amount ?? 0n),
    outflow30d: toDecimalString(outflowAgg._sum.amount ?? 0n),
    pendingPayrollApprovals,
    overdueInvoices,
  };

  // ── recent activity (merged + sorted) ───────────────────────────────
  const activity: ActivityItem[] = [
    ...recentOnchain.map((tx): ActivityItem => ({
      id: `onchain:${tx.id}`,
      kind: tx.direction === "IN" ? "onchain_in" : "onchain_out",
      title: tx.direction === "IN" ? "Payment received" : "Payment sent",
      subtitle: shortenAddress(tx.counterpartyAddress),
      amount: toDecimalString(tx.amount),
      status: tx.status,
      createdAt: tx.createdAt.toISOString(),
    })),
    ...recentInvoiceEvents.map((ev): ActivityItem => ({
      id: `invoice_event:${ev.id}`,
      kind: "invoice_event",
      title: invoiceEventLabel(ev.eventType),
      subtitle: ev.invoice.recipientIdentifier,
      amount: toDecimalString(ev.invoice.total),
      status: ev.eventType,
      createdAt: ev.createdAt.toISOString(),
    })),
    ...recentPayrollRuns.map((run): ActivityItem => ({
      id: `payroll_run:${run.id}`,
      kind: "payroll_run",
      title: "Payroll run",
      subtitle: payrollStatusLabel(run.status),
      amount: toDecimalString(run.totalAmount),
      status: run.status,
      createdAt: run.updatedAt.toISOString(),
    })),
    ...recentPaymentLinkPayments.map((p): ActivityItem => ({
      id: `payment_link_payment:${p.id}`,
      kind: "payment_link_payment",
      title: "Payment link payment",
      subtitle: p.paymentLink.description ?? `/pay/${p.paymentLink.slug}`,
      amount: toDecimalString(p.amountPaid ?? p.amountExpected),
      status: p.status,
      createdAt: p.createdAt.toISOString(),
    })),
  ]
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .slice(0, 20);
  
  const upcoming: UpcomingItem[] = [
    ...activePayrollSchedules.map((s): UpcomingItem => ({
      id: `payroll_schedule:${s.id}`,
      kind: "payroll_schedule",
      title: s.name?.trim() || "Payroll",
      subtitle: `${freqLabel(s.frequency)} · from ${s.sourceLedgerAccount.name}`,
      amount: null, // run amount is only known after generation
      nextAt: s.nextRunDate.toISOString(),
      href: "/payroll",
    })),
    ...activeRecurringTransfers.map((t): UpcomingItem => ({
      id: `recurring_transfer:${t.id}`,
      kind: "recurring_transfer",
      title: t.name?.trim() || "Recurring transfer",
      subtitle: t.destinationLedgerAccount?.name
        ? `→ ${t.destinationLedgerAccount.name}`
        : t.destinationIdentifier
          ? `→ ${t.destinationIdentifier}`
          : `${freqLabel(t.frequency)}`,
      amount: toDecimalString(t.amount),
      nextAt: t.nextExecutionDate.toISOString(),
      href: `/recurring/${t.id}`,
    })),
  ]
    .sort((a, b) => (a.nextAt < b.nextAt ? -1 : 1))
    .slice(0, 8);

  // ── monthly cash flow (last 12 months + prior 12 months) ────────────
  const monthlyTotals = new Map<string, { inflow: bigint; outflow: bigint }>();
  for (const tx of cashFlowTransactions) {
    const key = tx.createdAt.toISOString().slice(0, 7); // YYYY-MM (UTC)
    const entry = monthlyTotals.get(key) ?? { inflow: 0n, outflow: 0n };
    if (tx.direction === "IN") entry.inflow += tx.amount;
    else entry.outflow += tx.amount;
    monthlyTotals.set(key, entry);
  }

  const months: CashFlowMonth[] = [];
  let totalInflow = 0n;
  let totalOutflow = 0n;
  let priorTotalInflow = 0n;
  let priorTotalOutflow = 0n;

  for (let offset = 23; offset >= 0; offset--) {
    const d = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - offset, 1)
    );
    const key = d.toISOString().slice(0, 7);
    const entry = monthlyTotals.get(key) ?? { inflow: 0n, outflow: 0n };
    if (offset < 12) {
      totalInflow += entry.inflow;
      totalOutflow += entry.outflow;
      months.push({
        month: key,
        label: d.toLocaleString("en-US", { month: "short", timeZone: "UTC" }),
        inflow: toDecimalString(entry.inflow),
        outflow: toDecimalString(entry.outflow),
      });
    } else {
      priorTotalInflow += entry.inflow;
      priorTotalOutflow += entry.outflow;
    }
  }

  const cashFlow: DashboardCashFlow = {
    months,
    totalInflow: toDecimalString(totalInflow),
    totalOutflow: toDecimalString(totalOutflow),
    priorTotalInflow: toDecimalString(priorTotalInflow),
    priorTotalOutflow: toDecimalString(priorTotalOutflow),
  };

  const totalMicroUsdc = liquidBalance;
  const fiatVal = await valueUsdcInPreferredCurrency({
    orgId,
    usdcMicroAmount: totalMicroUsdc,
    now,
  });
  const fiat: DashboardFiat = {
    currency: fiatVal.currency,
    supported: fiatVal.supported,
    amount: fiatVal.amount,
    rate: fiatVal.rate,
    rateUpdatedAt: fiatVal.rateUpdatedAt,
    rateStatus: fiatVal.rateStatus,
    symbol: fiatVal.symbol,
    currencyName: fiatVal.currencyName,
  };

  return { kpis, buckets, upcoming, activity, cashFlow, fiat };
}

function shortenAddress(address: string): string {
  if (address.startsWith("0x") && address.length > 12) {
    return `${address.slice(0, 6)}…${address.slice(-4)}`;
  }
  return address;
}

function invoiceEventLabel(eventType: string): string {
  switch (eventType) {
    case "CREATED":
      return "Invoice created";
    case "SENT":
      return "Invoice sent";
    case "VIEWED":
      return "Invoice viewed";
    case "REMINDER_SENT":
      return "Reminder sent";
    case "PAID":
      return "Invoice paid";
    case "VOID":
      return "Invoice voided";
    default:
      return "Invoice updated";
  }
}

function payrollStatusLabel(status: string): string {
  switch (status) {
    case "DRAFT":
      return "Draft";
    case "PENDING_APPROVAL":
      return "Awaiting approval";
    case "PROCESSING":
      return "Processing";
    case "COMPLETED":
      return "Completed";
    case "FAILED":
      return "Failed";
    default:
      return status;
  }
}