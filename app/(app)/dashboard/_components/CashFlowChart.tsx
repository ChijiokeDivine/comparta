// app/(app)/dashboard/_components/CashFlowChart.tsx
"use client";

import { useEffect, useRef, useState } from "react";
import type { DashboardCashFlow } from "@/lib/insights/dashboard/getDashboardSummary";
import { useHideBalances, maskBalance } from "@/app/(app)/_components/HideBalancesProvider";
import { formatMoney } from "@/app/invoices/_components/format";
import { ChevronDown, SlidersHorizontal } from "lucide-react";

type Metric = "both" | "inflow" | "outflow" | "net";
type RangeMonths = 3 | 6 | 12;

const TICKS = 4;
const CHART_HEIGHT = 300;

const METRIC_LABEL: Record<Metric, string> = {
  both: "Cash flow",
  inflow: "Inflow",
  outflow: "Outflow",
  net: "Net",
};

const RANGE_LABEL: Record<RangeMonths, string> = {
  3: "Last 3 months",
  6: "Last 6 months",
  12: "Last 12 months",
};

const RANGE_OPTIONS: RangeMonths[] = [3, 6, 12];

function niceBounds(min: number, max: number): { axisMin: number; axisMax: number } {
  if (min === 0 && max <= 0) return { axisMin: 0, axisMax: 100 };
  const span = Math.max(max - min, 1);
  const rough = span / TICKS;
  const exp = Math.pow(10, Math.floor(Math.log10(rough)));
  const f = rough / exp;
  const step =
    (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * exp;
  return {
    axisMin: Math.floor(min / step) * step,
    axisMax: Math.ceil(max / step) * step,
  };
}

function formatAxisValue(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) {
    const m = value / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  if (abs >= 1_000) {
    const k = value / 1_000;
    return `${Number.isInteger(k) ? k : k.toFixed(1)}k`;
  }
  return value.toLocaleString("en-US", { maximumFractionDigits: 0 });
}

function formatUsd(value: number, signed = false): string {
  const abs = Math.abs(value).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const sign = value < 0 ? "-" : signed && value > 0 ? "+" : "";
  return `${sign}$${abs}`;
}

function sumField(
  months: DashboardCashFlow["months"],
  key: "inflow" | "outflow"
): number {
  return months.reduce((sum, m) => sum + Number(m[key]), 0);
}

export default function CashFlowChart({
  cashFlow,
}: {
  cashFlow: DashboardCashFlow;
}) {
  const { hideBalances } = useHideBalances();

  const [metric, setMetric] = useState<Metric>("both");
  const [range, setRange] = useState<RangeMonths>(12);
  const [showInflow, setShowInflow] = useState(true);
  const [showOutflow, setShowOutflow] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [optionsOpen, setOptionsOpen] = useState(false);

  const wrapRef = useRef<HTMLDivElement>(null);
  const [chartWidth, setChartWidth] = useState(1100);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w) setChartWidth(Math.max(320, w));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const activeMonths = cashFlow.months.slice(-range);
  const data = activeMonths.map((m) => {
    const inflow = Number(m.inflow);
    const outflow = Number(m.outflow);
    return {
      label: m.label,
      inflow,
      outflow,
      net: inflow - outflow,
      inflowRaw: m.inflow,
      outflowRaw: m.outflow,
    };
  });

  const totalInflow = sumField(activeMonths, "inflow");
  const totalOutflow = sumField(activeMonths, "outflow");
  const net = totalInflow - totalOutflow;

  const priorInflow =
    range === 12
      ? Number(cashFlow.priorTotalInflow)
      : sumField(
          cashFlow.months
            .slice(0, cashFlow.months.length - range)
            .slice(-range),
          "inflow"
        );
  const priorOutflow =
    range === 12
      ? Number(cashFlow.priorTotalOutflow)
      : sumField(
          cashFlow.months
            .slice(0, cashFlow.months.length - range)
            .slice(-range),
          "outflow"
        );
  const priorNet = priorInflow - priorOutflow;

  const headline =
    metric === "inflow" ? totalInflow : metric === "outflow" ? totalOutflow : net;
  const priorHeadline =
    metric === "inflow" ? priorInflow : metric === "outflow" ? priorOutflow : priorNet;
  const headlineSigned = metric === "net";

  // Values that will actually be plotted (respecting series visibility).
  const plotValues: number[] = [];
  for (const point of data) {
    if (metric === "both") {
      if (showInflow) plotValues.push(point.inflow);
      if (showOutflow) plotValues.push(point.outflow);
    } else if (metric === "inflow") {
      plotValues.push(point.inflow);
    } else if (metric === "outflow") {
      plotValues.push(point.outflow);
    } else {
      plotValues.push(point.net);
    }
  }

  const rawMin = metric === "net" ? Math.min(0, ...plotValues) : 0;
  const rawMax = Math.max(0, ...plotValues);
  const { axisMin, axisMax } = niceBounds(rawMin, rawMax);
  const axisSpan = axisMax - axisMin || 1;

  const padding = { top: 18, right: 20, bottom: 32, left: 56 };
  const innerW = Math.max(100, chartWidth - padding.left - padding.right);
  const innerH = CHART_HEIGHT - padding.top - padding.bottom;
  const groupW = innerW / Math.max(1, data.length);

  const seriesCount =
    metric === "both"
      ? (showInflow ? 1 : 0) + (showOutflow ? 1 : 0)
      : 1;
  const barW =
    seriesCount > 1
      ? Math.max(8, Math.min(22, groupW * 0.22))
      : Math.max(8, Math.min(30, groupW * 0.32));
  const barGap = Math.min(4, barW * 0.25);

  const yFor = (value: number) =>
    padding.top + ((axisMax - value) / axisSpan) * innerH;
  const baseY = metric === "net" ? yFor(0) : padding.top + innerH;

  const allZero = plotValues.every((v) => v === 0);
  const noSeries = metric === "both" && seriesCount === 0;

  const legendItems =
    metric === "both"
      ? [
          ...(showInflow ? [{ label: "Inflow", color: "#111827" }] : []),
          ...(showOutflow ? [{ label: "Outflow", color: "#D3D8E2" }] : []),
        ]
      : metric === "inflow"
        ? [{ label: "Inflow", color: "#111827" }]
        : metric === "outflow"
          ? [{ label: "Outflow", color: "#D3D8E2" }]
          : [{ label: "Net", color: "#111827" }];

  const displayHeadline = maskBalance(
    formatUsd(headline, headlineSigned),
    hideBalances
  );
  const displayPrior = maskBalance(formatUsd(priorHeadline), hideBalances);

  return (
    <div
      className="overflow-hidden rounded-2xl border border-[#E5E9F2] bg-white"
      data-tour="cash-flow"
    >
      {/* Details / controls */}
      <div className="px-5 pb-4 pt-5 md:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <div className="relative">
              <select
                aria-label="Chart metric"
                value={metric}
                onChange={(e) => setMetric(e.target.value as Metric)}
                className="appearance-none rounded-md border border-[#E5E9F2] bg-white py-1.5 pl-3 pr-8 text-xs font-medium text-[#0B1E3F] transition-colors hover:border-[#CBD5E1] focus:outline-none focus:ring-2 focus:ring-[#2A5CE6]/20"
              >
                {(Object.keys(METRIC_LABEL) as Metric[]).map((key) => (
                  <option key={key} value={key}>
                    {METRIC_LABEL[key]}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#7C8CA6]" />
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <select
                aria-label="Date range"
                value={range}
                onChange={(e) => setRange(Number(e.target.value) as RangeMonths)}
                className="appearance-none rounded-md border border-[#E5E9F2] bg-white py-1.5 pl-3 pr-8 text-xs font-medium text-[#0B1E3F] transition-colors hover:border-[#CBD5E1] focus:outline-none focus:ring-2 focus:ring-[#2A5CE6]/20"
              >
                {RANGE_OPTIONS.map((key) => (
                  <option key={key} value={key}>
                    {RANGE_LABEL[key]}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#7C8CA6]" />
            </div>

            <div className="relative">
              <button
                type="button"
                aria-label="Chart options"
                aria-expanded={optionsOpen}
                onClick={() => setOptionsOpen((v) => !v)}
                className={`inline-flex h-[30px] w-[34px] items-center justify-center rounded-md border text-[#0B1E3F] transition-colors ${
                  optionsOpen
                    ? "border-[#0B1E3F] bg-[#F5F7FA]"
                    : "border-[#E5E9F2] bg-white hover:border-[#CBD5E1]"
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
              </button>

              {optionsOpen && (
                <>
                  <div
                    className="fixed inset-0 z-10"
                    onClick={() => setOptionsOpen(false)}
                    aria-hidden="true"
                  />
                  <div className="absolute right-0 top-full z-20 mt-2 w-52 rounded-xl border border-[#E5E9F2] bg-white p-2 shadow-[0_8px_24px_rgba(11,30,63,0.08)]">
                    <p className="px-2 pb-1.5 pt-1 text-[10px] font-medium uppercase tracking-wider text-[#A0AEC0]">
                      Display
                    </p>
                    <label
                      className={`flex items-center justify-between rounded-lg px-2 py-1.5 text-xs text-[#0B1E3F] ${
                        metric === "both"
                          ? "cursor-pointer hover:bg-[#F7F9FC]"
                          : "cursor-not-allowed opacity-40"
                      }`}
                    >
                      Inflow bars
                      <input
                        type="checkbox"
                        checked={showInflow}
                        disabled={metric !== "both"}
                        onChange={(e) => setShowInflow(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[#0B1E3F]"
                      />
                    </label>
                    <label
                      className={`flex items-center justify-between rounded-lg px-2 py-1.5 text-xs text-[#0B1E3F] ${
                        metric === "both"
                          ? "cursor-pointer hover:bg-[#F7F9FC]"
                          : "cursor-not-allowed opacity-40"
                      }`}
                    >
                      Outflow bars
                      <input
                        type="checkbox"
                        checked={showOutflow}
                        disabled={metric !== "both"}
                        onChange={(e) => setShowOutflow(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[#0B1E3F]"
                      />
                    </label>
                    <label className="flex cursor-pointer items-center justify-between rounded-lg px-2 py-1.5 text-xs text-[#0B1E3F] hover:bg-[#F7F9FC]">
                      Grid lines
                      <input
                        type="checkbox"
                        checked={showGrid}
                        onChange={(e) => setShowGrid(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[#0B1E3F]"
                      />
                    </label>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="text-2xl font-semibold tracking-tight text-[#0B1E3F] tabular-nums md:text-[30px]">
              {displayHeadline}
            </p>
            <p className="mt-1 text-[11px] text-[#7C8CA6]">
              vs <span className="tabular-nums">{displayPrior}</span> last period
            </p>
          </div>

          {legendItems.length > 0 && (
            <div className="flex items-center gap-4 pb-0.5 text-[11px] text-[#7C8CA6]">
              {legendItems.map((item) => (
                <span key={item.label} className="inline-flex items-center gap-1.5">
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ background: item.color }}
                  />
                  {item.label}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Chart: full-bleed across the card */}
      <div ref={wrapRef} className="relative border-t border-[#F2F4F8]">
        <svg
          viewBox={`0 0 ${chartWidth} ${CHART_HEIGHT}`}
          className="block w-full"
          role="img"
          aria-label="Monthly cash flow chart"
        >
          {/* Grid lines + y-axis labels */}
          {Array.from({ length: TICKS + 1 }, (_, i) => {
            const value = axisMax - (axisSpan * i) / TICKS;
            const y = padding.top + (innerH * i) / TICKS;
            const isBaseline = Math.abs(value) < axisSpan / 10000;
            if (!showGrid && !isBaseline) return null;
            return (
              <g key={i}>
                <line
                  x1={padding.left}
                  x2={chartWidth - padding.right}
                  y1={y}
                  y2={y}
                  stroke="#E9EDF4"
                  strokeWidth={1}
                  strokeDasharray={isBaseline ? undefined : "4 4"}
                />
                {showGrid && (
                  <text
                    x={padding.left - 10}
                    y={y + 3}
                    textAnchor="end"
                    fontSize={10}
                    fill="#7C8CA6"
                  >
                    {formatAxisValue(value)}
                  </text>
                )}
              </g>
            );
          })}

          {/* Net zero line if 0 isn't on a tick */}
          {metric === "net" && showGrid && (
            <line
              x1={padding.left}
              x2={chartWidth - padding.right}
              y1={baseY}
              y2={baseY}
              stroke="#E9EDF4"
              strokeWidth={1}
            />
          )}

          {/* Bars */}
          {data.map((point, i) => {
            const groupX = padding.left + i * groupW + groupW / 2;
            const bars: Array<{
              key: string;
              value: number;
              color: string;
              tip: string;
            }> = [];

            if (metric === "both") {
              if (showInflow) {
                bars.push({
                  key: "inflow",
                  value: point.inflow,
                  color: "#111827",
                  tip: `${point.label} · Inflow: $${formatMoney(point.inflowRaw)}`,
                });
              }
              if (showOutflow) {
                bars.push({
                  key: "outflow",
                  value: point.outflow,
                  color: "#D3D8E2",
                  tip: `${point.label} · Outflow: $${formatMoney(point.outflowRaw)}`,
                });
              }
            } else if (metric === "inflow") {
              bars.push({
                key: "inflow",
                value: point.inflow,
                color: "#111827",
                tip: `${point.label} · Inflow: $${point.inflowRaw}`,
              });
            } else if (metric === "outflow") {
              bars.push({
                key: "outflow",
                value: point.outflow,
                color: "#D3D8E2",
                tip: `${point.label} · Outflow: $${formatMoney(point.outflowRaw)}`,
              });
            } else {
              bars.push({
                key: "net",
                value: point.net,
                color: point.net < 0 ? "#C3CAD6" : "#111827",
                tip: `${point.label} · Net: ${formatUsd(point.net, true)}`,
              });
            }

            const pairW = bars.length * barW + Math.max(0, bars.length - 1) * barGap;
            return (
              <g key={point.label + i}>
                {bars.map((bar, bi) => {
                  const h = (Math.abs(bar.value) / axisSpan) * innerH;
                  const x = groupX - pairW / 2 + bi * (barW + barGap);
                  const y = bar.value < 0 ? baseY : baseY - h;
                  return (
                    <rect
                      key={bar.key}
                      x={x}
                      y={y}
                      width={barW}
                      height={Math.max(bar.value !== 0 ? 1.5 : 0, h)}
                      rx={1.5}
                      fill={bar.color}
                      className="transition-opacity hover:opacity-70"
                    >
                      <title>{bar.tip}</title>
                    </rect>
                  );
                })}
                <text
                  x={groupX}
                  y={CHART_HEIGHT - 10}
                  textAnchor="middle"
                  fontSize={10}
                  fill="#7C8CA6"
                >
                  {point.label}
                </text>
              </g>
            );
          })}
        </svg>

        {(allZero || noSeries) && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="rounded-full bg-white/90 px-2.5 py-1 text-[11px] text-[#7C8CA6]">
              {noSeries
                ? "Select a series to display"
                : "No cash flow in this period yet"}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
