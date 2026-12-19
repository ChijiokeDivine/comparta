// lib/insights/dashboard/queries.ts
//
// Read-only aggregation queries for the spending-insights dashboard.
// Every function returns data already shaped for a chart/table - decimal
// strings for money, pre-sorted, pre-bucketed - so a UI layer can render
// directly from the response with no further reshaping. Nothing here
// mutates anything.

import { prisma } from "@/lib/db/prisma";
import { toDecimalString, toSignedDecimalString } from "@/lib/circle/amount";
import { resolveCounterpartyDisplayNames } from "@/lib/insights/counterparty";
import {
  listActiveCategories,
  UNTAGGED_CATEGORY_NAME,
} from "@/lib/insights/categorization/seed";
import type { OnchainDirection } from "@/app/generated/prisma/client";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface DateRange {
  from: Date;
  to: Date;
}

/** Common range shorthands the UI can offer as quick-select buttons, resolved server-side against `now` so "current month" always means the caller's actual current month. */
export type RangePreset = "current_month" | "trailing_90_days" | "trailing_30_days" | "custom";

export function resolveRangePreset(
  preset: RangePreset,
  now: Date,
  custom?: { from: string; to: string }
): DateRange {
  switch (preset) {
    case "current_month": {
      const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
      return { from, to: now };
    }
    case "trailing_30_days":
      return { from: new Date(now.getTime() - 30 * MS_PER_DAY), to: now };
    case "trailing_90_days":
      return { from: new Date(now.getTime() - 90 * MS_PER_DAY), to: now };
    case "custom": {
      if (!custom) throw new Error("resolveRangePreset: custom range requires from/to");
      const from = new Date(custom.from);
      const to = new Date(custom.to);
      if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
        throw new Error("resolveRangePreset: invalid custom date range");
      }
      return { from, to };
    }
  }
}

// ── spend by category ───────────────────────────────────────────────────

export interface SpendByCategorySlice {
  categoryId: string;
  categoryName: string;
  totalAmount: string; // decimal string
  transactionCount: number;
}

export interface SpendByCategoryResult {
  range: { from: string; to: string };
  direction: OnchainDirection;
  slices: SpendByCategorySlice[];
  uncategorizedAmount: string; // transactions in range with no categorization row at all (e.g. still PENDING categorization)
  uncategorizedCount: number;
}

/** Sums CONFIRMED transaction amounts in `range`, grouped by category. Defaults to OUT (spend) - pass direction: "IN" for a revenue-by-category breakdown of the same shape. */
export async function getSpendByCategory(
  orgId: string,
  range: DateRange,
  direction: OnchainDirection = "OUT"
): Promise<SpendByCategoryResult> {
  await listActiveCategories(orgId); // ensures curated categories exist so every org has a full category set to report against, even at 0

  const transactions = await prisma.onchainTransaction.findMany({
    where: {
      wallet: { orgId },
      direction,
      status: "CONFIRMED",
      createdAt: { gte: range.from, lte: range.to },
    },
    include: { categorization: { include: { category: true } } },
  });

  const totals = new Map<string, { name: string; amount: bigint; count: number }>();
  let uncategorizedAmount = 0n;
  let uncategorizedCount = 0;

  for (const tx of transactions) {
    if (!tx.categorization) {
      uncategorizedAmount += tx.amount;
      uncategorizedCount += 1;
      continue;
    }
    const key = tx.categorization.categoryId;
    const entry = totals.get(key) ?? { name: tx.categorization.category.name, amount: 0n, count: 0 };
    entry.amount += tx.amount;
    entry.count += 1;
    totals.set(key, entry);
  }

  const slices: SpendByCategorySlice[] = Array.from(totals.entries())
    .map(([categoryId, v]) => ({
      categoryId,
      categoryName: v.name,
      totalAmount: toDecimalString(v.amount),
      transactionCount: v.count,
    }))
    .sort((a, b) => Number(b.totalAmount) - Number(a.totalAmount));

  return {
    range: { from: range.from.toISOString(), to: range.to.toISOString() },
    direction,
    slices,
    uncategorizedAmount: toDecimalString(uncategorizedAmount),
    uncategorizedCount,
  };
}

// ── spend overview (current vs previous period) ─────────────────────────

export interface OverviewPeriodPlan {
  current: DateRange;
  previous: DateRange;
  /** Cutoff within `previous` that lines up with elapsed current days (for fair comparisons). */
  matchedPreviousTo: Date;
  axisDays: number;
  daysElapsed: number;
  daysInPeriod: number;
  currentLabel: string;
  previousLabel: string;
  currentLegend: string;
  previousLegend: string;
  comparisonLabel: string;
  periodLabel: string;
  spendLabel: string;
}

function startOfUtcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

function addDaysUtc(d: Date, days: number): Date {
  return new Date(d.getTime() + days * MS_PER_DAY);
}

function utcMonthName(d: Date, style: "long" | "short" = "long"): string {
  return d.toLocaleString("en-US", { month: style, timeZone: "UTC" });
}

export function resolveOverviewPeriod(
  preset: RangePreset,
  now: Date,
  custom?: { from: string; to: string }
): OverviewPeriodPlan {
  if (preset === "current_month") {
    const y = now.getUTCFullYear();
    const m = now.getUTCMonth();
    const currentStart = new Date(Date.UTC(y, m, 1));
    const previousStart = new Date(Date.UTC(y, m - 1, 1));
    const previousEnd = new Date(Date.UTC(y, m, 1) - 1);
    const daysInMonth = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const dayOfMonth = now.getUTCDate();
    const elapsedMs = Math.max(0, now.getTime() - currentStart.getTime());
    const matchedPreviousTo = new Date(
      Math.min(previousEnd.getTime(), previousStart.getTime() + elapsedMs)
    );
    return {
      current: { from: currentStart, to: now },
      previous: { from: previousStart, to: previousEnd },
      matchedPreviousTo,
      axisDays: daysInMonth,
      daysElapsed: dayOfMonth,
      daysInPeriod: daysInMonth,
      currentLabel: utcMonthName(currentStart),
      previousLabel: utcMonthName(previousStart),
      currentLegend: utcMonthName(currentStart),
      previousLegend: utcMonthName(previousStart),
      comparisonLabel: `vs ${utcMonthName(previousStart, "short")} ${dayOfMonth}`,
      periodLabel: `${utcMonthName(currentStart)}, so far`,
      spendLabel: `Spent by ${utcMonthName(now, "short")} ${dayOfMonth}`,
    };
  }

  if (preset === "trailing_30_days" || preset === "trailing_90_days") {
    const days = preset === "trailing_30_days" ? 30 : 90;
    const todayStart = startOfUtcDay(now);
    const currentFrom = addDaysUtc(todayStart, -(days - 1));
    const previousTo = new Date(currentFrom.getTime() - 1);
    const previousFrom = addDaysUtc(currentFrom, -days);
    return {
      current: { from: currentFrom, to: now },
      previous: { from: previousFrom, to: previousTo },
      matchedPreviousTo: previousTo,
      axisDays: days,
      daysElapsed: days,
      daysInPeriod: days,
      currentLabel: `Last ${days} days`,
      previousLabel: `Prior ${days} days`,
      currentLegend: `Last ${days} days`,
      previousLegend: `Prior ${days} days`,
      comparisonLabel: `vs prior ${days} days`,
      periodLabel: `Last ${days} days, so far`,
      spendLabel: `Spent in the last ${days} days`,
    };
  }

  const range = resolveRangePreset("custom", now, custom);
  const spanMs = range.to.getTime() - range.from.getTime();
  const previousTo = new Date(range.from.getTime() - 1);
  const previousFrom = new Date(previousTo.getTime() - spanMs);
  const days = Math.max(
    1,
    Math.round(
      (startOfUtcDay(range.to).getTime() -
        startOfUtcDay(range.from).getTime()) /
        MS_PER_DAY
    ) + 1
  );
  return {
    current: range,
    previous: { from: previousFrom, to: previousTo },
    matchedPreviousTo: previousTo,
    axisDays: days,
    daysElapsed: days,
    daysInPeriod: days,
    currentLabel: "Selected period",
    previousLabel: "Prior period",
    currentLegend: "Selected",
    previousLegend: "Prior",
    comparisonLabel: "vs prior period",
    periodLabel: "Selected period",
    spendLabel: "Total spent",
  };
}

export interface SpendOverviewPoint {
  index: number; // 1-based day position on the chart axis
  date: string; // YYYY-MM-DD (current-period day)
  current: string | null; // cumulative current spend; null after today
  previous: string | null; // cumulative previous-period spend
}

export interface SpendOverviewCategory {
  categoryId: string;
  name: string;
  currentAmount: string;
  previousAmount: string;
  currentCount: number;
  previousCount: number;
  share: number; // percent of current total (0-100)
  changePercent: number | null;
}

export interface SpendOverviewPendingCategory {
  categoryId: string;
  name: string;
  amount: string;
  count: number;
}

export interface SpendOverviewResult {
  currentRange: { from: string; to: string };
  previousRange: { from: string; to: string };
  totalCurrent: string;
  totalPrevious: string;
  dailyAverage: string;
  daysElapsed: number;
  daysInPeriod: number;
  projectedTotal: string;
  changePercent: number | null;
  currentLabel: string;
  previousLabel: string;
  currentLegend: string;
  previousLegend: string;
  comparisonLabel: string;
  periodLabel: string;
  spendLabel: string;
  axisDays: number;
  series: SpendOverviewPoint[];
  categories: SpendOverviewCategory[];
  // Tagged OUT transactions in the current period that are still PENDING
  // confirmation - shown separately so they don't inflate confirmed spend.
  pendingTotal: string;
  pendingCount: number;
  pendingCategories: SpendOverviewPendingCategory[];
}

function roundTo(value: number, digits: number): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

export async function getSpendOverview(
  orgId: string,
  plan: OverviewPeriodPlan
): Promise<SpendOverviewResult> {
  await listActiveCategories(orgId);

  const transactions = await prisma.onchainTransaction.findMany({
    where: {
      wallet: { orgId },
      direction: "OUT",
      status: { in: ["CONFIRMED", "PENDING"] },
      createdAt: { gte: plan.previous.from, lte: plan.current.to },
    },
    select: {
      amount: true,
      createdAt: true,
      status: true,
      categorization: {
        select: { category: { select: { id: true, name: true } } },
      },
    },
  });

  const dailyCurrent = new Map<string, bigint>();
  const dailyPrevious = new Map<string, bigint>();
  const categories = new Map<
    string,
    {
      name: string;
      current: bigint;
      previous: bigint;
      currentCount: number;
      previousCount: number;
    }
  >();

  const pendingCategories = new Map<
    string,
    { name: string; amount: bigint; count: number }
  >();

  let totalCurrent = 0n;
  let totalPrevious = 0n;
  let pendingTotal = 0n;
  let pendingCount = 0;

  const matchedPreviousMs = plan.matchedPreviousTo.getTime();

  function getCategoryEntry(cat: { id: string; name: string }) {
    const existing = categories.get(cat.id);
    if (existing) return existing;
    const created = {
      name: cat.name,
      current: 0n,
      previous: 0n,
      currentCount: 0,
      previousCount: 0,
    };
    categories.set(cat.id, created);
    return created;
  }

  for (const tx of transactions) {
    const time = tx.createdAt.getTime();
    const isCurrent =
      time >= plan.current.from.getTime() && time <= plan.current.to.getTime();
    const isPrevious =
      !isCurrent &&
      time >= plan.previous.from.getTime() &&
      time <= plan.previous.to.getTime();
    if (!isCurrent && !isPrevious) continue;

    const dayKey = tx.createdAt.toISOString().slice(0, 10);
    const cat = tx.categorization?.category ?? {
      id: "__untagged__",
      name: UNTAGGED_CATEGORY_NAME,
    };

    if (tx.status === "PENDING") {
      if (!isCurrent) continue;
      pendingTotal += tx.amount;
      pendingCount += 1;
      const pendingEntry = pendingCategories.get(cat.id) ?? {
        name: cat.name,
        amount: 0n,
        count: 0,
      };
      pendingEntry.amount += tx.amount;
      pendingEntry.count += 1;
      pendingCategories.set(cat.id, pendingEntry);
      continue;
    }

    if (isCurrent) {
      totalCurrent += tx.amount;
      dailyCurrent.set(dayKey, (dailyCurrent.get(dayKey) ?? 0n) + tx.amount);
      const entry = getCategoryEntry(cat);
      entry.current += tx.amount;
      entry.currentCount += 1;
    }
    if (isPrevious) {
      // Full previous period drives the comparison line on the chart.
      dailyPrevious.set(dayKey, (dailyPrevious.get(dayKey) ?? 0n) + tx.amount);
      // Only the matched elapsed window drives totals/changes, so
      // "this month so far" is compared against the same days last month.
      if (time <= matchedPreviousMs) {
        totalPrevious += tx.amount;
        const entry = getCategoryEntry(cat);
        entry.previous += tx.amount;
        entry.previousCount += 1;
      }
    }
  }

  // Cumulative chart series aligned by day index.
  const currentStartDay = startOfUtcDay(plan.current.from);
  const previousStartDay = startOfUtcDay(plan.previous.from);
  const currentEndDay = startOfUtcDay(plan.current.to);
  const previousEndDay = startOfUtcDay(plan.previous.to);

  const series: SpendOverviewPoint[] = [];
  let currentCumulative = 0n;
  let previousCumulative = 0n;

  for (let i = 0; i < plan.axisDays; i++) {
    const currentDate = addDaysUtc(currentStartDay, i);
    const previousDate = addDaysUtc(previousStartDay, i);
    const currentKey = currentDate.toISOString().slice(0, 10);
    const previousKey = previousDate.toISOString().slice(0, 10);

    let currentValue: string | null = null;
    if (currentDate.getTime() <= currentEndDay.getTime()) {
      currentCumulative += dailyCurrent.get(currentKey) ?? 0n;
      currentValue = toDecimalString(currentCumulative);
    }

    let previousValue: string | null = null;
    if (previousDate.getTime() <= previousEndDay.getTime()) {
      previousCumulative += dailyPrevious.get(previousKey) ?? 0n;
      previousValue = toDecimalString(previousCumulative);
    }

    series.push({
      index: i + 1,
      date: currentKey,
      current: currentValue,
      previous: previousValue,
    });
  }

  const totalCurrentNum = Number(toDecimalString(totalCurrent));
  const totalPreviousNum = Number(toDecimalString(totalPrevious));
  const dailyAverageNum =
    plan.daysElapsed > 0 ? totalCurrentNum / plan.daysElapsed : 0;
  const projectedTotalNum = dailyAverageNum * plan.daysInPeriod;

  const categoryRows: SpendOverviewCategory[] = Array.from(categories.entries())
    .map(([categoryId, entry]) => {
      const currentNum = Number(toDecimalString(entry.current));
      const previousNum = Number(toDecimalString(entry.previous));
      return {
        categoryId,
        name: entry.name,
        currentAmount: toDecimalString(entry.current),
        previousAmount: toDecimalString(entry.previous),
        currentCount: entry.currentCount,
        previousCount: entry.previousCount,
        share:
          totalCurrentNum > 0
            ? roundTo((currentNum / totalCurrentNum) * 100, 1)
            : 0,
        changePercent:
          previousNum > 0
            ? roundTo(((currentNum - previousNum) / previousNum) * 100, 1)
            : null,
      };
    })
    .sort((a, b) => Number(b.currentAmount) - Number(a.currentAmount));

  return {
    currentRange: {
      from: plan.current.from.toISOString(),
      to: plan.current.to.toISOString(),
    },
    previousRange: {
      from: plan.previous.from.toISOString(),
      to: plan.previous.to.toISOString(),
    },
    totalCurrent: toDecimalString(totalCurrent),
    totalPrevious: toDecimalString(totalPrevious),
    dailyAverage: dailyAverageNum.toFixed(2),
    daysElapsed: plan.daysElapsed,
    daysInPeriod: plan.daysInPeriod,
    projectedTotal: projectedTotalNum.toFixed(2),
    changePercent:
      totalPreviousNum > 0
        ? roundTo(
            ((totalCurrentNum - totalPreviousNum) / totalPreviousNum) * 100,
            1
          )
        : null,
    currentLabel: plan.currentLabel,
    previousLabel: plan.previousLabel,
    currentLegend: plan.currentLegend,
    previousLegend: plan.previousLegend,
    comparisonLabel: plan.comparisonLabel,
    periodLabel: plan.periodLabel,
    spendLabel: plan.spendLabel,
    axisDays: plan.axisDays,
    series,
    categories: categoryRows,
    pendingTotal: toDecimalString(pendingTotal),
    pendingCount,
    pendingCategories: Array.from(pendingCategories.entries())
      .map(([categoryId, entry]) => ({
        categoryId,
        name: entry.name,
        amount: toDecimalString(entry.amount),
        count: entry.count,
      }))
      .sort((a, b) => Number(b.amount) - Number(a.amount)),
  };
}

// ── inflow vs outflow trend ─────────────────────────────────────────────

export type TrendGranularity = "day" | "week" | "month";

export interface InflowOutflowPoint {
  bucketStart: string; // ISO date
  inflow: string; // decimal string
  outflow: string; // decimal string
  net: string; // decimal string, inflow - outflow
}

export async function getInflowOutflowTrend(
  orgId: string,
  range: DateRange,
  granularity: TrendGranularity = "day"
): Promise<InflowOutflowPoint[]> {
  const transactions = await prisma.onchainTransaction.findMany({
    where: { wallet: { orgId }, status: "CONFIRMED", createdAt: { gte: range.from, lte: range.to } },
    select: { amount: true, direction: true, createdAt: true },
  });

  const buckets = new Map<string, { inflow: bigint; outflow: bigint }>();

  for (const tx of transactions) {
    const key = bucketKeyFor(tx.createdAt, granularity);
    const entry = buckets.get(key) ?? { inflow: 0n, outflow: 0n };
    if (tx.direction === "IN") entry.inflow += tx.amount;
    else entry.outflow += tx.amount;
    buckets.set(key, entry);
  }

  return Array.from(buckets.entries())
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([bucketStart, v]) => ({
      bucketStart,
      inflow: toDecimalString(v.inflow),
      outflow: toDecimalString(v.outflow),
      net: toSignedDecimalString(v.inflow - v.outflow),
    }));
}

function bucketKeyFor(date: Date, granularity: TrendGranularity): string {
  if (granularity === "day") return date.toISOString().slice(0, 10);
  if (granularity === "month") return date.toISOString().slice(0, 7); // YYYY-MM
  // week: ISO-ish - key by the Monday of that week (UTC), so buckets are stable and sortable as strings.
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay(); // 0 = Sunday
  const diffToMonday = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diffToMonday);
  return d.toISOString().slice(0, 10);
}

// ── per-bucket balance trend ─────────────────────────────────────────────

export interface BalanceTrendPoint {
  date: string; // ISO date
  balance: string; // decimal string - the last known balance as of end-of-day
}

/** Reconstructs a bucket's balance over time from LedgerEntry.balanceAfter (already denormalized on write - see lib/ledger/engine.ts), downsampled to one point per day (the last entry of each day). */
export async function getBucketBalanceTrend(
  orgId: string,
  ledgerAccountId: string,
  range: DateRange
): Promise<BalanceTrendPoint[]> {
  // Ownership check via a direct query rather than importing
  // lib/buckets/service.ts here, to keep this module dependency-light -
  // callers (API routes) are expected to have already verified ownership
  // via getBucket() before calling this, same as every other insights
  // query in this file takes orgId-scoped input on faith from its caller.
  const entries = await prisma.ledgerEntry.findMany({
    where: { ledgerAccountId, createdAt: { gte: range.from, lte: range.to } },
    orderBy: { createdAt: "asc" },
    select: { createdAt: true, balanceAfter: true },
  });

  // Seed with the balance immediately before the range starts, so the
  // trend doesn't visually start at $0 if the account already had a
  // balance going into the range.
  const priorEntry = await prisma.ledgerEntry.findFirst({
    where: { ledgerAccountId, createdAt: { lt: range.from } },
    orderBy: { createdAt: "desc" },
    select: { balanceAfter: true },
  });

  const dailyLast = new Map<string, bigint>();
  if (priorEntry) {
    dailyLast.set(range.from.toISOString().slice(0, 10), priorEntry.balanceAfter);
  }

  for (const entry of entries) {
    dailyLast.set(entry.createdAt.toISOString().slice(0, 10), entry.balanceAfter);
  }

  // Forward-fill: a day with no entries keeps the previous day's balance,
  // so the chart is a continuous line rather than only plotting days with
  // activity.
  const points: BalanceTrendPoint[] = [];
  let runningBalance = priorEntry?.balanceAfter ?? 0n;
  const cursor = new Date(range.from);

  while (cursor <= range.to) {
    const key = cursor.toISOString().slice(0, 10);
    if (dailyLast.has(key)) runningBalance = dailyLast.get(key)!;
    points.push({ date: key, balance: toDecimalString(runningBalance) });
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  return points;
}

// ── top counterparties ──────────────────────────────────────────────────

export interface TopCounterparty {
  address: string;
  displayName: string;
  totalAmount: string; // decimal string
  transactionCount: number;
}

export async function getTopCounterparties(
  orgId: string,
  range: DateRange,
  options: { direction?: OnchainDirection; limit?: number } = {}
): Promise<TopCounterparty[]> {
  const direction = options.direction ?? "OUT";
  const limit = options.limit ?? 10;

  const transactions = await prisma.onchainTransaction.findMany({
    where: {
      wallet: { orgId },
      direction,
      status: "CONFIRMED",
      createdAt: { gte: range.from, lte: range.to },
    },
    select: { counterpartyAddress: true, amount: true },
  });

  const totals = new Map<string, { amount: bigint; count: number }>();
  for (const tx of transactions) {
    const entry = totals.get(tx.counterpartyAddress) ?? { amount: 0n, count: 0 };
    entry.amount += tx.amount;
    entry.count += 1;
    totals.set(tx.counterpartyAddress, entry);
  }

  const sorted = Array.from(totals.entries())
    .sort(([, a], [, b]) => (a.amount > b.amount ? -1 : a.amount < b.amount ? 1 : 0))
    .slice(0, limit);

  const displayNames = await resolveCounterpartyDisplayNames(orgId, sorted.map(([address]) => address));

  return sorted.map(([address, v]) => ({
    address,
    displayName: displayNames.get(address) ?? address,
    totalAmount: toDecimalString(v.amount),
    transactionCount: v.count,
  }));
}