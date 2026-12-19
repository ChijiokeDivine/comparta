// app/(app)/insights/_components/SpendOverviewChart.tsx
//
// Cumulative-spend line chart for the Insights overview: current period
// (brand blue) vs the prior period (muted gray), with a hover/scrub
// tooltip and a marker on the latest elapsed day.

"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { formatMoney } from "@/app/invoices/_components/format";

export interface SpendOverviewPoint {
  index: number; // 1-based day position
  date: string; // YYYY-MM-DD
  current: string | null; // cumulative current; null after today
  previous: string | null; // cumulative previous period
}

interface Props {
  series: SpendOverviewPoint[];
  axisDays: number;
  currentLegend: string;
  previousLegend: string;
}

const BRAND = "#2A5CE6";
const MUTED_LINE = "#A7B0C0";
const GRID = "#EEF1F6";
const AXIS_TEXT = "#7C8CA6";
const DARK = "#0B1E3F";

const HEIGHT = 236;
const PAD_LEFT = 10;
const PAD_RIGHT = 46;
const PAD_TOP = 26;
const PAD_BOTTOM = 28;
const TICKS = 4;

function formatAxis(value: number): string {
  if (value <= 0) return "$0";
  const abs = Math.abs(value);
  if (abs >= 1_000_000) {
    const m = value / 1_000_000;
    return `$${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  if (abs >= 1_000) {
    const k = value / 1_000;
    return `$${Number.isInteger(k) ? k : k.toFixed(1)}k`;
  }
  return `$${value.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

function niceMax(maxValue: number): number {
  if (!Number.isFinite(maxValue) || maxValue <= 0) return 100;
  const rough = maxValue / TICKS;
  const exp = Math.pow(10, Math.floor(Math.log10(rough)));
  const f = rough / exp;
  const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * exp;
  return Math.ceil(maxValue / step) * step;
}

function shortDate(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** Smooth Catmull-Rom-ish path through points. */
function smoothPath(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) return "";
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? p2;
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${c1x} ${c1y}, ${c2x} ${c2y}, ${p2.x} ${p2.y}`;
  }
  return d;
}

export default function SpendOverviewChart({
  series,
  axisDays,
  currentLegend,
  previousLegend,
}: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(680);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = (w: number) => {
      if (w > 0) setWidth(Math.max(260, Math.round(w)));
    };
    update(el.getBoundingClientRect().width);
    const observer = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w) update(w);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const currentValues = useMemo(
    () => series.map((p) => (p.current == null ? null : Number(p.current))),
    [series]
  );
  const previousValues = useMemo(
    () => series.map((p) => (p.previous == null ? null : Number(p.previous))),
    [series]
  );

  const lastCurrentIndex = useMemo(() => {
    for (let i = currentValues.length - 1; i >= 0; i--) {
      if (currentValues[i] != null) return i;
    }
    return -1;
  }, [currentValues]);

  const plotW = Math.max(1, width - PAD_LEFT - PAD_RIGHT);
  const plotH = HEIGHT - PAD_TOP - PAD_BOTTOM;
  const totalDays = Math.max(1, axisDays);

  const dataMax = Math.max(
    0,
    ...currentValues.map((v) => v ?? 0),
    ...previousValues.map((v) => v ?? 0)
  );
  const axisMax = niceMax(dataMax);

  const xFor = (i: number) =>
    totalDays === 1
      ? PAD_LEFT + plotW / 2
      : PAD_LEFT + (i / (totalDays - 1)) * plotW;
  const yFor = (v: number) => PAD_TOP + plotH * (1 - v / axisMax);

  const currentPts: Array<{ x: number; y: number; i: number }> = [];
  const previousPts: Array<{ x: number; y: number; i: number }> = [];
  for (let i = 0; i < totalDays; i++) {
    const c = currentValues[i];
    if (c != null) currentPts.push({ x: xFor(i), y: yFor(c), i });
    const p = previousValues[i];
    if (p != null) previousPts.push({ x: xFor(i), y: yFor(p), i });
  }

  const currentPath = smoothPath(currentPts);
  const previousPath = smoothPath(previousPts);

  const selectedIndex =
    hoverIndex != null
      ? Math.max(0, Math.min(hoverIndex, lastCurrentIndex >= 0 ? lastCurrentIndex : 0))
      : lastCurrentIndex;
  const selected =
    selectedIndex >= 0 && selectedIndex < series.length && currentValues[selectedIndex] != null
      ? {
          x: xFor(selectedIndex),
          y: yFor(currentValues[selectedIndex] as number),
          value: currentValues[selectedIndex] as number,
          date: series[selectedIndex].date,
        }
      : null;

  const yTicks = Array.from({ length: TICKS + 1 }, (_, k) => {
    const value = (axisMax / TICKS) * (TICKS - k);
    return { value, y: yFor(value) };
  });

  const xTickIndices = useMemo(() => {
    if (totalDays <= 1) return [0];
    if (totalDays <= 31) {
      const indices: number[] = [];
      for (let i = 0; i < totalDays; i += 7) indices.push(i);
      const last = totalDays - 1;
      const prev = indices[indices.length - 1];
      if (prev !== last) {
        if (last - prev < 4 && indices.length > 1) indices[indices.length - 1] = last;
        else indices.push(last);
      }
      return indices;
    }
    const raw = [0, 0.25, 0.5, 0.75, 1].map((r) => Math.round(r * (totalDays - 1)));
    return Array.from(new Set(raw));
  }, [totalDays]);

  function handlePointer(clientX: number) {
    const el = wrapRef.current;
    if (!el || lastCurrentIndex < 0) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((clientX - rect.left) / rect.width) * width;
    const ratio = Math.max(0, Math.min(1, (svgX - PAD_LEFT) / plotW));
    const idx = Math.round(ratio * (totalDays - 1));
    setHoverIndex(Math.max(0, Math.min(idx, lastCurrentIndex)));
  }

  if (series.length === 0) {
    return (
      <div ref={wrapRef} className="h-[220px] flex items-center justify-center text-sm text-[#7C8CA6]">
        No spend in this range yet.
      </div>
    );
  }

  const tooltipValue = selected ? `$${formatMoney(selected.value.toFixed(2))}` : "";
  const tooltipDate = selected ? shortDate(selected.date) : "";
  const tooltipW = Math.max(
    104,
    (tooltipValue.length + tooltipDate.length) * 6.4 + 40
  );
  const tooltipH = 28;

  let tooltipX = selected ? selected.x + 14 : 0;
  if (selected && tooltipX + tooltipW > width - 4) {
    tooltipX = selected.x - tooltipW - 14;
  }
  tooltipX = Math.max(4, tooltipX);
  let tooltipY = selected ? selected.y - tooltipH - 8 : 0;
  if (selected && tooltipY < 2) tooltipY = selected.y + 12;

  return (
    <div ref={wrapRef} className="w-full select-none">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <span className="text-xs text-[#3E4A6B]">Cumulative spend</span>
        <div className="flex items-center gap-4 text-[11px] text-[#3E4A6B]">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-[2px] w-4 rounded-full" style={{ backgroundColor: BRAND }} />
            {currentLegend}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-[2px] w-4 rounded-full" style={{ backgroundColor: MUTED_LINE }} />
            {previousLegend}
          </span>
        </div>
      </div>

      <svg
        width={width}
        height={HEIGHT}
        viewBox={`0 0 ${width} ${HEIGHT}`}
        className="block max-w-full"
        role="img"
        aria-label={`Cumulative spend: ${currentLegend} versus ${previousLegend}`}
        onPointerMove={(e) => {
          if (e.pointerType === "mouse") handlePointer(e.clientX);
        }}
        onPointerDown={(e) => handlePointer(e.clientX)}
        onPointerLeave={() => setHoverIndex(null)}
      >
        {/* Horizontal gridlines + right-side y labels */}
        {yTicks.map((tick) => (
          <g key={tick.value}>
            <line
              x1={PAD_LEFT}
              x2={PAD_LEFT + plotW}
              y1={tick.y}
              y2={tick.y}
              stroke={GRID}
              strokeWidth={1}
            />
            <text
              x={width - 4}
              y={tick.y + 3.5}
              textAnchor="end"
              fontSize={11}
              fill={AXIS_TEXT}
            >
              {formatAxis(tick.value)}
            </text>
          </g>
        ))}

        {/* X labels */}
        {xTickIndices.map((i) => (
          <text
            key={i}
            x={xFor(i)}
            y={HEIGHT - 8}
            textAnchor={i === 0 ? "start" : i === totalDays - 1 ? "end" : "middle"}
            fontSize={11}
            fill={AXIS_TEXT}
          >
            {series[i] ? shortDate(series[i].date) : ""}
          </text>
        ))}

        {/* Prior period line */}
        {previousPath && (
          <path
            d={previousPath}
            fill="none"
            stroke={MUTED_LINE}
            strokeWidth={1.6}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {/* Current period line */}
        {currentPath && (
          <path
            d={currentPath}
            fill="none"
            stroke={BRAND}
            strokeWidth={2.2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {/* Selected marker */}
        {selected && (
          <g>
            <line
              x1={selected.x}
              x2={selected.x}
              y1={selected.y}
              y2={PAD_TOP + plotH}
              stroke="#B8C1D1"
              strokeWidth={1}
              strokeDasharray="2 3"
            />
            <circle cx={selected.x} cy={selected.y} r={15} fill={BRAND} opacity={0.14} />
            <circle cx={selected.x} cy={selected.y} r={4.5} fill="#FFFFFF" stroke={BRAND} strokeWidth={2.2} />

            <g transform={`translate(${tooltipX}, ${tooltipY})`}>
              <rect width={tooltipW} height={tooltipH} rx={tooltipH / 2} fill={DARK} />
              <text
                x={tooltipW / 2}
                y={tooltipH / 2 + 3.5}
                textAnchor="middle"
                fontSize={11}
                fontWeight={600}
                fill="#FFFFFF"
              >
                <tspan fill="#FFFFFF">{tooltipValue}</tspan>
                <tspan fill="#A7B8D4" dx={6}>
                  {tooltipDate}
                </tspan>
              </text>
            </g>
          </g>
        )}
      </svg>
    </div>
  );
}
