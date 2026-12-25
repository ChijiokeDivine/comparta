import type { MonthlyPoint } from "@/lib/admin/queries";
import { percent } from "@/lib/admin/format";

const AXIS_DIVISIONS = 4;
const GRID_COLOR = "#F2F4F8";
const BASELINE_COLOR = "#E5E9F2";
const LABEL_COLOR = "#7C8CA6";

const FLOW_SERIES = [
  { key: "sent", label: "Sent", color: "#0B1E3F" },
  { key: "received", label: "Received", color: "#2A5CE6" },
  { key: "offramped", label: "Offramped", color: "#B8C2D3" },
] as const;

function trim(value: number): string {
  return Number(value.toFixed(2)).toString();
}

function niceStep(rawMax: number): number {
  if (!Number.isFinite(rawMax) || rawMax <= 0) return 1;
  const rough = rawMax / AXIS_DIVISIONS;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const normalized = rough / magnitude;
  const factor =
    normalized <= 1
      ? 1
      : normalized <= 2
        ? 2
        : normalized <= 2.5
          ? 2.5
          : normalized <= 5
            ? 5
            : 10;
  return factor * magnitude;
}

function formatMoneyAxis(value: number): string {
  if (value === 0) return "$0";
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `$${trim(value / 1_000_000)}M`;
  if (abs >= 1_000) return `$${trim(value / 1_000)}k`;
  return `$${trim(value)}`;
}

function formatUsd(value: number): string {
  return `$${value.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function MoneyFlowChart({ data }: { data: MonthlyPoint[] }) {
  const width = 800;
  const height = 240;
  const pad = { top: 12, right: 8, bottom: 30, left: 52 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const values = data.flatMap((point) => [point.sent, point.received, point.offramped]);
  const step = niceStep(Math.max(0, ...values));
  const axisMax = step * AXIS_DIVISIONS;
  const ticks = Array.from({ length: AXIS_DIVISIONS + 1 }, (_, index) => index * step);
  const groupW = innerW / Math.max(1, data.length);
  const barW = Math.max(3, Math.min(11, groupW / 5));
  const barGap = 2;
  const totalW = barW * FLOW_SERIES.length + barGap * (FLOW_SERIES.length - 1);

  const summary = data
    .map(
      (point) =>
        `${point.label}: sent ${formatUsd(point.sent)}, received ${formatUsd(point.received)}, offramped ${formatUsd(point.offramped)}`
    )
    .join("; ");

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px] text-[#7C8CA6]">
        {FLOW_SERIES.map((series) => (
          <span key={series.key} className="inline-flex items-center gap-2">
            <span
              aria-hidden="true"
              className="h-2 w-2 rounded-[2px]"
              style={{ background: series.color }}
            />
            {series.label}
          </span>
        ))}
      </div>

      <div className="-mx-2 overflow-x-auto px-2">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-auto w-full min-w-[640px]"
          role="img"
          aria-label={`Monthly money flow, last 12 months. ${summary}`}
        >
          {ticks.map((tick, index) => {
            const y = pad.top + innerH - (tick / axisMax) * innerH;
            return (
              <g key={tick}>
                <line
                  x1={pad.left}
                  x2={width - pad.right}
                  y1={y}
                  y2={y}
                  stroke={index === 0 ? BASELINE_COLOR : GRID_COLOR}
                  strokeWidth={1}
                />
                <text
                  x={pad.left - 10}
                  y={y + 3.5}
                  textAnchor="end"
                  fontSize={10}
                  fill={LABEL_COLOR}
                >
                  {formatMoneyAxis(tick)}
                </text>
              </g>
            );
          })}

          {data.map((point, index) => {
            const groupX = pad.left + index * groupW + (groupW - totalW) / 2;
            return (
              <g key={point.key}>
                {FLOW_SERIES.map((series, seriesIndex) => {
                  const value = point[series.key];
                  if (value <= 0) return null;
                  const barH = axisMax > 0 ? (value / axisMax) * innerH : 0;
                  return (
                    <rect
                      key={series.key}
                      x={groupX + seriesIndex * (barW + barGap)}
                      y={pad.top + innerH - barH}
                      width={barW}
                      height={Math.max(1, barH)}
                      rx={1}
                      fill={series.color}
                    >
                      <title>{`${point.label} · ${series.label}: ${formatUsd(value)}`}</title>
                    </rect>
                  );
                })}
                <text
                  x={pad.left + index * groupW + groupW / 2}
                  y={height - 8}
                  textAnchor="middle"
                  fontSize={10}
                  fill={LABEL_COLOR}
                >
                  {point.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

export function SignupChart({
  data,
}: {
  data: Array<{ label: string; count: number }>;
}) {
  const width = 800;
  const height = 220;
  const pad = { top: 12, right: 8, bottom: 30, left: 36 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const maxCount = Math.max(0, ...data.map((point) => point.count));
  const step = Math.max(1, Math.ceil(maxCount / AXIS_DIVISIONS));
  const axisMax = step * AXIS_DIVISIONS;
  const ticks = Array.from({ length: AXIS_DIVISIONS + 1 }, (_, index) => index * step);
  const groupW = innerW / Math.max(1, data.length);
  const barW = Math.max(4, Math.min(22, groupW * 0.36));

  const summary = data
    .map((point) => `${point.label}: ${point.count} new user${point.count === 1 ? "" : "s"}`)
    .join("; ");

  return (
    <div className="-mx-2 overflow-x-auto px-2">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full min-w-[640px]"
        role="img"
        aria-label={`New users per month, last 12 months. ${summary}`}
      >
        {ticks.map((tick, index) => {
          const y = pad.top + innerH - (tick / axisMax) * innerH;
          return (
            <g key={tick}>
              <line
                x1={pad.left}
                x2={width - pad.right}
                y1={y}
                y2={y}
                stroke={index === 0 ? BASELINE_COLOR : GRID_COLOR}
                strokeWidth={1}
              />
              <text
                x={pad.left - 10}
                y={y + 3.5}
                textAnchor="end"
                fontSize={10}
                fill={LABEL_COLOR}
              >
                {tick}
              </text>
            </g>
          );
        })}

        {data.map((point, index) => {
          const barH = axisMax > 0 ? (point.count / axisMax) * innerH : 0;
          const x = pad.left + index * groupW + (groupW - barW) / 2;
          return (
            <g key={point.label + index}>
              {point.count > 0 ? (
                <rect
                  x={x}
                  y={pad.top + innerH - barH}
                  width={barW}
                  height={Math.max(1, barH)}
                  rx={1}
                  fill="#0B1E3F"
                >
                  <title>{`${point.label}: ${point.count} new user${point.count === 1 ? "" : "s"}`}</title>
                </rect>
              ) : null}
              <text
                x={pad.left + index * groupW + groupW / 2}
                y={height - 8}
                textAnchor="middle"
                fontSize={10}
                fill={LABEL_COLOR}
              >
                {point.label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function BreakdownList({
  items,
}: {
  items: Array<{ label: string; value: number }>;
}) {
  const total = items.reduce((sum, item) => sum + item.value, 0);

  if (items.length === 0) {
    return <p className="text-xs text-[#7C8CA6]">No data yet.</p>;
  }

  return (
    <div className="space-y-5">
      {items.map((item) => {
        const width = total > 0 ? (item.value / total) * 100 : 0;
        return (
          <div key={item.label}>
            <div className="flex items-baseline justify-between gap-4 text-xs">
              <span className="font-medium text-[#0B1E3F]">{item.label}</span>
              <span className="text-[#7C8CA6] tabular-nums">
                {item.value.toLocaleString("en-US")} · {percent(item.value, total)}%
              </span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-[2px] bg-[#F2F4F8]">
              <div
                className="h-full rounded-[2px] bg-[#2A5CE6]"
                style={{ width: `${width}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
