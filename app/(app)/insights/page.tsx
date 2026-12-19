// app/(app)/insights/page.tsx
"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import InsightsSubNav from "./_components/InsightsSubNav";
import SpendOverviewChart, {
  type SpendOverviewPoint,
} from "./_components/SpendOverviewChart";
import { formatMoney } from "@/app/invoices/_components/format";

interface SpendSlice {
  categoryId: string;
  categoryName: string;
  totalAmount: string;
  transactionCount: number;
}

interface TrendPoint {
  bucketStart: string;
  inflow: string;
  outflow: string;
  net: string;
}

interface SpendOverviewCategory {
  categoryId: string;
  name: string;
  currentAmount: string;
  previousAmount: string;
  currentCount: number;
  previousCount: number;
  share: number;
  changePercent: number | null;
}

interface SpendOverviewPendingCategory {
  categoryId: string;
  name: string;
  amount: string;
  count: number;
}

interface SpendOverview {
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
  pendingTotal: string;
  pendingCount: number;
  pendingCategories: SpendOverviewPendingCategory[];
}

interface OverviewData {
  spendByCategory: {
    slices: SpendSlice[];
    uncategorizedAmount: string;
    uncategorizedCount: number;
  };
  trend: TrendPoint[];
  overview: SpendOverview;
}

const PRESETS = [
  { value: "current_month", label: "This month" },
  { value: "trailing_30_days", label: "Last 30 days" },
  { value: "trailing_90_days", label: "Last 90 days" },
] as const;

// Brand navy, brand blue (in place of the reference's orange), then the
// same gray ramp as the reference for subsequent categories.
const CATEGORY_COLORS = [
  "#0B1E3F",
  "#2A5CE6",
  "#5B6474",
  "#8B93A3",
  "#C7CDD8",
  "#DCE2EB",
];

function categoryColor(index: number): string {
  return CATEGORY_COLORS[index % CATEGORY_COLORS.length];
}

function formatShare(share: number): string {
  if (share > 0 && share < 1) return "<1%";
  return `${Math.round(share)}%`;
}

function changeDisplay(changePercent: number | null): {
  text: string;
  className: string;
} {
  if (changePercent == null) return { text: "—", className: "text-[#7C8CA6]" };
  if (changePercent === 0) return { text: "0%", className: "text-[#7C8CA6]" };
  const rounded = Math.round(changePercent);
  const text = `${changePercent > 0 ? "+" : ""}${rounded}%`;
  return {
    text,
    className: changePercent > 0 ? "text-[#D92D20]" : "text-[#12A150]",
  };
}

export default function InsightsOverviewPage() {
  const [preset, setPreset] =
    useState<(typeof PRESETS)[number]["value"]>("trailing_90_days");
  const [result, setResult] = useState<{
    preset: string;
    data?: OverviewData;
    error?: string;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/insights/overview?preset=${preset}`, { cache: "no-store" })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) {
          setResult({
            preset,
            error: body.error ?? "Failed to load insights",
          });
          return;
        }
        setResult({ preset, data: body });
      })
      .catch(() => {
        if (!cancelled) {
          setResult({ preset, error: "Failed to load insights" });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [preset]);

  const loading = result?.preset !== preset;
  const error = loading ? null : result?.error ?? null;
  const data = loading ? null : result?.data ?? null;
  const overview = data?.overview ?? null;

  const categories = useMemo(() => {
    if (!overview) return [];
    return overview.categories
      .filter((c) => Number(c.currentAmount) > 0)
      .slice(0, 6);
  }, [overview]);

  const pendingCategories = useMemo(() => {
    if (!overview) return [];
    return overview.pendingCategories.filter((c) => Number(c.amount) > 0);
  }, [overview]);

  const change = changeDisplay(overview?.changePercent ?? null);

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#0B1E3F]">
            Insights
          </h1>
          <p className="mt-0.5 text-sm text-[#7C8CA6]">
            {overview?.periodLabel ?? "Spending overview"}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map((p) => (
            <button
              key={p.value}
              type="button"
              onClick={() => setPreset(p.value)}
              className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                preset === p.value
                  ? "border-[#2A5CE6] bg-[#2A5CE6] text-white"
                  : "border-[#E5E9F2] bg-white text-[#3E4A6B] hover:border-[#2A5CE6]"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <InsightsSubNav active="overview" />

      {error && (
        <div className="rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {loading ? (
        <div
          className="space-y-5"
          role="status"
          aria-busy="true"
          aria-label="Loading insights"
        >
          <div className="rounded-2xl border border-[#E5E9F2] bg-white p-5 space-y-4">
            <div className="h-3.5 w-28 animate-pulse rounded bg-[#E5E9F2]" />
            <div className="h-9 w-44 animate-pulse rounded bg-[#E5E9F2]" />
            <div className="h-52 w-full animate-pulse rounded-xl bg-[#F7F8FB]" />
            <div className="grid grid-cols-3 gap-3 border-t border-[#EEF1F6] pt-4">
              {[0, 1, 2].map((i) => (
                <div key={i} className="space-y-2">
                  <div className="h-3 w-20 animate-pulse rounded bg-[#E5E9F2]" />
                  <div className="h-4 w-16 animate-pulse rounded bg-[#E5E9F2]" />
                </div>
              ))}
            </div>
          </div>
          <div className="space-y-3">
            <div className="h-5 w-32 animate-pulse rounded bg-[#E5E9F2]" />
            <div className="rounded-2xl border border-[#E5E9F2] bg-white p-5 space-y-3">
              <div className="h-2.5 w-full animate-pulse rounded-full bg-[#F2F4F8]" />
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="flex items-center justify-between">
                  <div className="h-4 w-28 animate-pulse rounded bg-[#E5E9F2]" />
                  <div className="h-4 w-16 animate-pulse rounded bg-[#E5E9F2]" />
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : overview ? (
        <>
          <section className="rounded-2xl border border-[#E5E9F2] bg-white p-5 sm:p-6">
            <p className="text-xs font-medium text-[#7C8CA6]">
              {overview.spendLabel}
            </p>
            <p className="mt-1 text-[34px] sm:text-4xl font-semibold tracking-tight text-[#0B1E3F] tabular-nums leading-none">
              ${formatMoney(overview.totalCurrent)}
            </p>

            <div className="mt-4">
              <SpendOverviewChart
                key={`${preset}-${overview.currentRange.from}`}
                series={overview.series}
                axisDays={overview.axisDays}
                currentLegend={overview.currentLegend}
                previousLegend={overview.previousLegend}
              />
            </div>

            <div className="mt-4 grid grid-cols-3 gap-3 border-t border-[#EEF1F6] pt-4">
              <div className="min-w-0">
                <p className="text-[11px] sm:text-xs text-[#7C8CA6]">
                  Daily average
                </p>
                <p className="mt-0.5 text-sm font-semibold text-[#0B1E3F] tabular-nums">
                  ${formatMoney(overview.dailyAverage)}
                </p>
              </div>
              <div className="min-w-0">
                <p className="text-[11px] sm:text-xs text-[#7C8CA6]">
                  {overview.comparisonLabel}
                </p>
                <p className={`mt-0.5 text-sm font-semibold tabular-nums ${change.className}`}>
                  {change.text}
                </p>
              </div>
              <div className="min-w-0">
                <p className="text-[11px] sm:text-xs text-[#7C8CA6]">
                  On pace for
                </p>
                <p className="mt-0.5 text-sm font-semibold text-[#0B1E3F] tabular-nums">
                  ${formatMoney(overview.projectedTotal)}
                </p>
              </div>
            </div>
          </section>

          <section>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#0B1E3F]">
                Top categories
              </h2>
              <Link
                href="/wallet/transfers"
                className="text-xs font-semibold text-[#2A5CE6] hover:underline"
              >
                Manage tags
              </Link>
            </div>

            <div className="rounded-2xl border border-[#E5E9F2] bg-white p-5 sm:p-6">
              {categories.length === 0 ? (
                <p className="text-sm text-[#7C8CA6]">
                  {pendingCategories.length > 0
                    ? "No confirmed spend in this range yet — pending transfers are listed below."
                    : "No confirmed spend in this range yet. Try a wider range above."}
                </p>
              ) : (
                <>
                  <div
                    className="flex h-2.5 w-full items-stretch gap-1 sm:h-3"
                    aria-hidden="true"
                  >
                    {categories.map((cat, i) => (
                      <div
                        key={cat.categoryId}
                        className="h-full rounded-full"
                        style={{
                          width: `${Math.max(cat.share, 0)}%`,
                          minWidth: cat.share > 0 ? 6 : 0,
                          backgroundColor: categoryColor(i),
                          flex: "0 0 auto",
                        }}
                      />
                    ))}
                  </div>

                  <div className="mt-4 divide-y divide-[#F2F4F8]">
                    {categories.map((cat, i) => {
                      const catChange = changeDisplay(cat.changePercent);
                      return (
                        <div
                          key={cat.categoryId}
                          className="grid grid-cols-[minmax(0,1fr)_44px_52px_auto] sm:grid-cols-[minmax(0,1fr)_64px_72px_110px] items-center gap-2 py-3 first:pt-0 last:pb-0"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span
                              className="inline-block h-4 w-1 shrink-0 rounded-full"
                              style={{ backgroundColor: categoryColor(i) }}
                            />
                            <span className="truncate text-sm font-medium text-[#0B1E3F]">
                              {cat.name}
                            </span>
                          </div>
                          <span className="text-right text-xs sm:text-sm text-[#3E4A6B] tabular-nums">
                            {formatShare(cat.share)}
                          </span>
                          <span
                            className={`text-right text-xs sm:text-sm tabular-nums ${catChange.className}`}
                          >
                            {catChange.text}
                          </span>
                          <span className="text-right text-sm font-semibold text-[#0B1E3F] tabular-nums">
                            ${formatMoney(cat.currentAmount)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}

              {pendingCategories.length > 0 && (
                <div
                  className={`${
                    categories.length === 0
                      ? "mt-4"
                      : "mt-4 border-t border-[#EEF1F6] pt-4"
                  } space-y-2.5`}
                >
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[#7C8CA6]">
                    Pending confirmation
                  </p>
                  {pendingCategories.map((cat) => (
                    <div
                      key={cat.categoryId}
                      className="flex items-center justify-between gap-2 text-xs sm:text-sm"
                    >
                      <span className="flex min-w-0 items-center gap-2 text-[#3E4A6B]">
                        <span className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-[#C7CDD8]" />
                        <span className="truncate">{cat.name}</span>
                        <span className="shrink-0 text-[11px] text-[#7C8CA6]">
                          {cat.count} pending
                        </span>
                      </span>
                      <span className="shrink-0 font-medium text-[#3E4A6B] tabular-nums">
                        ${formatMoney(cat.amount)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
