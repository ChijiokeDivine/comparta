// app/admin/(dashboard)/_components/ui.tsx
// Server-safe presentational primitives for the admin console.

import type { ReactNode } from "react";
import { Info } from "lucide-react";

export function Card({
  children,
  className = "",
  id,
}: {
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <div
      id={id}
      className={`rounded-[0.35rem] border border-neutral-200 bg-white ${className}`}
    >
      {children}
    </div>
  );
}

export function Tooltip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="group relative inline-flex items-center">
      {children}
      <span
        role="tooltip"
        className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-2 hidden w-max max-w-[240px] -translate-x-1/2 whitespace-normal rounded-[0.35rem] bg-black px-2.5 py-1.5 text-[11px] font-normal leading-relaxed text-white shadow-lg group-hover:block"
      >
        {label}
      </span>
    </span>
  );
}

export function StatCard({
  label,
  value,
  sub,
  tooltip,
  accent = false,
}: {
  label: string;
  value: string;
  sub?: string;
  tooltip?: string;
  accent?: boolean;
}) {
  return (
    <Card className="p-4">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">{label}</p>
        {tooltip && (
          <Tooltip label={tooltip}>
            <Info size={13} className="text-neutral-400 transition group-hover:text-[#2A5CE6]" />
          </Tooltip>
        )}
      </div>
      <p className={`mt-2 text-2xl font-semibold tracking-tight ${accent ? "text-[#2A5CE6]" : "text-neutral-900"}`}>
        {value}
      </p>
      {sub && <p className="mt-1 text-xs text-neutral-500">{sub}</p>}
    </Card>
  );
}

export function ProgressBar({
  label,
  value,
  total,
  caption,
}: {
  label: string;
  value: number;
  total: number;
  caption?: string;
}) {
  const pct = total > 0 ? Math.min(100, Math.round((value / total) * 100)) : 0;
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between text-xs">
        <span className="font-medium text-neutral-700">{label}</span>
        <span className="text-neutral-500">{caption ?? `${pct}%`}</span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-[0.35rem] bg-neutral-100">
        <div className="h-full rounded-[0.35rem] bg-[#2A5CE6]" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

const TONES: Record<string, string> = {
  neutral: "border-neutral-200 bg-neutral-50 text-neutral-600",
  success: "border-emerald-200 bg-emerald-50 text-emerald-700",
  warn: "border-amber-200 bg-amber-50 text-amber-700",
  danger: "border-red-200 bg-red-50 text-red-700",
  blue: "border-blue-200 bg-blue-50 text-[#1A3FA8]",
};

export function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: keyof typeof TONES | string;
}) {
  return (
    <span
      className={`inline-flex items-center rounded-[0.35rem] border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
        TONES[tone] ?? TONES.neutral
      }`}
    >
      {children}
    </span>
  );
}

export function SectionHeader({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="text-sm font-semibold text-neutral-900">{title}</h2>
        {description && <p className="mt-0.5 text-xs text-neutral-500">{description}</p>}
      </div>
      {action}
    </div>
  );
}

export function EmptyState({ message }: { message: string }) {
  return (
    <div className="rounded-[0.35rem] border border-dashed border-neutral-200 px-4 py-10 text-center text-sm text-neutral-500">
      {message}
    </div>
  );
}

export type ChartPoint = {
  label: string;
  sent: number;
  received: number;
  offramped: number;
};

/** Dependency-free single-series bar chart for signup trends. */
export function MiniBarChart({
  data,
  height = 150,
}: {
  data: Array<{ label: string; count: number }>;
  height?: number;
}) {
  const width = 760;
  const padding = { top: 12, right: 12, bottom: 26, left: 12 };
  const innerW = width - padding.left - padding.right;
  const innerH = height - padding.top - padding.bottom;
  const max = Math.max(1, ...data.map((d) => d.count));
  const groupW = innerW / Math.max(1, data.length);
  const barW = Math.max(6, Math.min(26, groupW * 0.5));

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full" role="img" aria-label="New users per month">
      {data.map((point, i) => {
        const barH = (point.count / max) * innerH;
        const x = padding.left + i * groupW + (groupW - barW) / 2;
        return (
          <g key={point.label + i}>
            <rect
              x={x}
              y={padding.top + innerH - barH}
              width={barW}
              height={Math.max(point.count > 0 ? 1 : 0, barH)}
              fill="#111111"
              rx={1}
            >
              <title>{`${point.label}: ${point.count} new user${point.count === 1 ? "" : "s"}`}</title>
            </rect>
            <text x={x + barW / 2} y={height - 8} textAnchor="middle" fontSize={10} fill="#737373">
              {point.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/** Dependency-free grouped bar chart. Native <title> gives hover tooltips. */
export function FlowChart({ data, height = 190 }: { data: ChartPoint[]; height?: number }) {
  const width = 760;
  const padding = { top: 16, right: 12, bottom: 28, left: 12 };
  const innerW = width - padding.left - padding.right;
  const innerH = height - padding.top - padding.bottom;
  const max = Math.max(1, ...data.flatMap((d) => [d.sent, d.received, d.offramped]));
  const groupW = innerW / Math.max(1, data.length);
  const barW = Math.max(3, Math.min(14, groupW / 4));

  const series = [
    { key: "sent" as const, color: "#111111", label: "Sent" },
    { key: "received" as const, color: "#2A5CE6", label: "Received" },
    { key: "offramped" as const, color: "#a3a3a3", label: "Offramped" },
  ];

  return (
    <div>
      <div className="mb-3 flex items-center gap-4 text-[11px] text-neutral-500">
        {series.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-[2px]" style={{ background: s.color }} />
            {s.label}
          </span>
        ))}
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full" role="img" aria-label="Monthly money flow">
        {[0, 0.25, 0.5, 0.75, 1].map((t) => (
          <line
            key={t}
            x1={padding.left}
            x2={width - padding.right}
            y1={padding.top + innerH * t}
            y2={padding.top + innerH * t}
            stroke="#f0f0f0"
            strokeWidth={1}
          />
        ))}
        {data.map((point, i) => {
          const groupX = padding.left + i * groupW + groupW / 2;
          return (
            <g key={point.label + i}>
              {series.map((s, si) => {
                const value = point[s.key];
                const barH = (value / max) * innerH;
                const x = groupX - (barW * series.length) / 2 + si * barW;
                return (
                  <rect
                    key={s.key}
                    x={x}
                    y={padding.top + innerH - barH}
                    width={barW - 1}
                    height={Math.max(value > 0 ? 1 : 0, barH)}
                    fill={s.color}
                    rx={1}
                  >
                    <title>{`${point.label} · ${s.label}: $${value.toLocaleString("en-US", { maximumFractionDigits: 2 })}`}</title>
                  </rect>
                );
              })}
              <text
                x={groupX}
                y={height - 8}
                textAnchor="middle"
                fontSize={10}
                fill="#737373"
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
