// app/(app)/dashboard/_components/CashFlowChart.tsx
"use client";

import type { DashboardCashFlow } from "@/lib/insights/dashboard/getDashboardSummary";
import { formatMoney } from "@/app/invoices/_components/format";
import { useHideBalances, maskBalance } from "@/app/(app)/_components/HideBalancesProvider";

const CHART = {
  width: 720,
  height: 230,
  paddingTop: 10,
  paddingRight: 8,
  paddingBottom: 28,
  paddingLeft: 46,
};

const TICKS = 4;

function niceAxisMax(value: number): number {
  if (value <= 0) return 100;
  const roughStep = value / TICKS;
  const exp = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const f = roughStep / exp;
  const niceStep =
    (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * exp;
  return niceStep * TICKS;
}

function formatAxisValue(value: number): string {
  if (value >= 1_000_000) {
    const m = value / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  if (value >= 1_000) {
    const k = value / 1_000;
    return `${Number.isInteger(k) ? k : k.toFixed(1)}k`;
  }
  return value.toLocaleString("en-US", { maximumFractionDigits: 0 });
}

export default function CashFlowChart({
  cashFlow,
}: {
  cashFlow: DashboardCashFlow;
}) {
  const { hideBalances } = useHideBalances();

  const months = cashFlow.months;
  const data = months.map((m) => ({
    label: m.label,
    inflow: Number(m.inflow),
    outflow: Number(m.outflow),
    inflowRaw: m.inflow,
    outflowRaw: m.outflow,
  }));

  const maxValue = Math.max(1, ...data.flatMap((d) => [d.inflow, d.outflow]));
  const axisMax = niceAxisMax(maxValue);

  const innerW = CHART.width - CHART.paddingLeft - CHART.paddingRight;
  const innerH = CHART.height - CHART.paddingTop - CHART.paddingBottom;
  const groupW = innerW / Math.max(1, data.length);
  const barW = Math.max(6, Math.min(13, groupW * 0.24));
  const barGap = Math.min(3, barW * 0.3);

  const allZero = data.every((d) => d.inflow === 0 && d.outflow === 0);

  const total = maskBalance(`$${formatMoney(cashFlow.totalInflow)}`, hideBalances);
  const prior = maskBalance(`$${formatMoney(cashFlow.priorTotalInflow)}`, hideBalances);

  return (
    <div className="rounded-2xl border border-[#E5E9F2] bg-white p-5">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="inline-flex items-center gap-1 rounded-md border border-[#E5E9F2] px-2.5 py-1 text-[11px] font-medium text-[#0B1E3F]">
            Cash flow
          </div>
          <p className="mt-4 text-2xl md:text-[28px] font-semibold tracking-tight text-[#0B1E3F] tabular-nums">
            {total}
          </p>
          <p className="mt-1 text-[11px] text-[#7C8CA6]">
            vs{" "}
            <span className="tabular-nums">{prior}</span> last period
          </p>
        </div>

        <div className="flex flex-col items-end gap-2 shrink-0">
          <span className="inline-flex items-center rounded-md border border-[#E5E9F2] px-2.5 py-1 text-[11px] text-[#7C8CA6]">
            Last 12 months
          </span>
          <div className="flex items-center gap-4 text-[11px] text-[#7C8CA6]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#111827]" />
              Inflow
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#D3D8E2]" />
              Outflow
            </span>
          </div>
        </div>
      </div>

      {/* Chart */}
      <div className="relative mt-2">
        <svg
          viewBox={`0 0 ${CHART.width} ${CHART.height}`}
          className="w-full h-auto"
          role="img"
          aria-label="Monthly cash inflow and outflow over the last 12 months"
        >
          {/* Grid lines + y-axis labels */}
          {Array.from({ length: TICKS + 1 }, (_, i) => {
            const value = axisMax * (1 - i / TICKS);
            const y = CHART.paddingTop + (innerH * i) / TICKS;
            return (
              <g key={i}>
                <line
                  x1={CHART.paddingLeft}
                  x2={CHART.width - CHART.paddingRight}
                  y1={y}
                  y2={y}
                  stroke="#E9EDF4"
                  strokeWidth={1}
                  strokeDasharray={i === TICKS ? undefined : "4 4"}
                />
                <text
                  x={CHART.paddingLeft - 10}
                  y={y + 3}
                  textAnchor="end"
                  fontSize={10}
                  fill="#7C8CA6"
                >
                  {formatAxisValue(value)}
                </text>
              </g>
            );
          })}

          {/* Grouped bars */}
          {data.map((point, i) => {
            const groupX = CHART.paddingLeft + i * groupW + groupW / 2;
            const pairW = barW * 2 + barGap;
            const inflowH = (point.inflow / axisMax) * innerH;
            const outflowH = (point.outflow / axisMax) * innerH;
            const baseY = CHART.paddingTop + innerH;
            return (
              <g key={point.label + i}>
                <rect
                  x={groupX - pairW / 2}
                  y={baseY - inflowH}
                  width={barW}
                  height={Math.max(point.inflow > 0 ? 1.5 : 0, inflowH)}
                  rx={1.5}
                  fill="#111827"
                >
                  <title>{`${point.label} · Inflow: $${formatMoney(point.inflowRaw)}`}</title>
                </rect>
                <rect
                  x={groupX - pairW / 2 + barW + barGap}
                  y={baseY - outflowH}
                  width={barW}
                  height={Math.max(point.outflow > 0 ? 1.5 : 0, outflowH)}
                  rx={1.5}
                  fill="#D3D8E2"
                >
                  <title>{`${point.label} · Outflow: $${formatMoney(point.outflowRaw)}`}</title>
                </rect>
                <text
                  x={groupX}
                  y={CHART.height - 8}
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

        {allZero && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="rounded-full bg-white/90 px-2 py-1 text-[11px] text-[#7C8CA6]">
              No cash flow in this period yet
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
