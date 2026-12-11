"use client";

import Link from "next/link";
import { formatMoney } from "@/app/invoices/_components/format";
import { useHideBalances, maskBalance } from "@/app/(app)/_components/HideBalancesProvider";
import type { ListBucketsWithBalancesItem } from "@/lib/buckets/service";

/* ---------- Grain / noise ---------- */
const NOISE_SVG = `<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'>
  <filter id='n'>
    <feTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/>
    <feColorMatrix type='saturate' values='0'/>
  </filter>
  <rect width='100%' height='100%' filter='url(#n)'/>
</svg>`;
const NOISE_URL = `url("data:image/svg+xml,${encodeURIComponent(NOISE_SVG)}")`;

/* ---------- Gradient palettes ---------- */
type Spot = [color: string, x: number, y: number, size: number];
type Palette = { base: string; spots: Spot[] };

const BLUE_PALETTE: Palette = {
  base: "#478BFF",
  spots: [
    ["#B5D7FF", 72, 76, 56],
    ["#3272F0", 12, 12, 60],
    ["#8AC0FF", 88, 20, 46],
  ],
};

const SUNSET_PALETTE: Palette = {
  base: "#F5937A",
  spots: [
    ["#FF7A85", 10, 8, 54],
    ["#FFD28A", 85, 34, 46],
    ["#57D692", 20, 92, 54],
    ["#6DA3FF", 94, 88, 42],
  ],
};

const GRAPHITE_PALETTE: Palette = {
  base: "#27272A",
  spots: [
    ["#64646D", 82, 16, 54],
    ["#38383E", 14, 88, 58],
    ["#85858F", 92, 92, 36],
  ],
};

const SLATE_PALETTE: Palette = {
  base: "#76879E",
  spots: [
    ["#DCE4EF", 84, 14, 54],
    ["#475569", 12, 86, 58],
    ["#A8B6C8", 64, 62, 38],
  ],
};

const VIOLET_PALETTE: Palette = {
  base: "#8062FF",
  spots: [
    ["#D4C2FF", 78, 78, 52],
    ["#543CE0", 10, 10, 60],
    ["#FFA3E2", 92, 16, 42],
  ],
};

const EMERALD_PALETTE: Palette = {
  base: "#2AB88B",
  spots: [
    ["#99F5D0", 76, 78, 52],
    ["#148260", 10, 10, 60],
    ["#B9EE5A", 92, 16, 36],
  ],
};

const DARK_PALETTES: Palette[] = [GRAPHITE_PALETTE, SLATE_PALETTE];
const OTHER_PALETTES: Palette[] = [BLUE_PALETTE, SUNSET_PALETTE, VIOLET_PALETTE];

function hash(str: string) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
  return h;
}

function paletteForBucket(bucket: ListBucketsWithBalancesItem): Palette {
  const normalizedType = String(bucket.type).trim().toUpperCase();
  const key = `${bucket.id}:${normalizedType}`;

  if (normalizedType === "SAVINGS") {
    return EMERALD_PALETTE;
  }

  if (normalizedType === "PAYROLL" || normalizedType === "RESERVE") {
    return DARK_PALETTES[hash(key) % DARK_PALETTES.length];
  }

  return OTHER_PALETTES[hash(key) % OTHER_PALETTES.length];
}

function paletteBackground(p: Palette) {
  return [
    ...p.spots.map(
      ([c, x, y, s]) => `radial-gradient(circle at ${x}% ${y}%, ${c} 0%, transparent ${s}%)`
    ),
    p.base,
  ].join(", ");
}

/* ---------- Icon ---------- */
function BucketIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <ellipse cx="12" cy="6" rx="8" ry="3" />
      <path d="M4 6l2 12c.2 1.5 2.7 3 6 3s5.8-1.5 6-3l2-12" />
    </svg>
  );
}

export default function BucketsGridClient({
  buckets,
  canManage,
}: {
  buckets: ListBucketsWithBalancesItem[];
  canManage: boolean;
}) {
  const { hideBalances } = useHideBalances();

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-[#0B1E3F]">Buckets</h1>
        {canManage && (
          <Link
            href="/buckets/new"
            className="btn-3d btn-3d--sm"
            style={
              {
                "--btn-bg": "#2A5CE6",
                "--btn-bg-hover": "#2450d1",
                "--btn-edge": "#1A3FA8",
                "--btn-edge-hover": "#17358f",
                color: "#ffffff",
              } as React.CSSProperties
            }
          >
            New bucket
          </Link>
        )}
      </div>

      {buckets.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#E5E9F2] bg-white px-5 py-8 text-center text-sm text-[#7C8CA6]">
          No buckets yet.{" "}
          {canManage && (
            <Link href="/buckets/new" className="font-medium text-[#2A5CE6] hover:underline">
              Create your first one
            </Link>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {buckets.map((bucket) => {
            const palette = paletteForBucket(bucket);

            return (
              <Link
                key={bucket.id}
                href={`/buckets/${bucket.id}`}
                className="group relative flex min-h-[150px] flex-col justify-between overflow-hidden rounded-2xl p-4 text-white shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg"
                style={{ background: paletteBackground(palette) }}
              >
                {/* light contrast scrim */}
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/5 via-transparent to-black/15"
                />

                {/* grain overlay */}
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-0 opacity-25 transition-opacity duration-200 group-hover:opacity-35"
                  style={{
                    backgroundImage: NOISE_URL,
                    backgroundSize: "160px 160px",
                    mixBlendMode: "overlay",
                  }}
                />

                {/* top row */}
                <div className="relative z-10 flex items-start justify-between gap-3">
                  <p className="truncate text-sm font-medium text-white drop-shadow-xs">
                    {bucket.name}
                  </p>
                  <span className="shrink-0 rounded-full border border-white/15 bg-black/25 px-2.5 py-0.5 text-[11px] font-medium capitalize text-white/95 backdrop-blur-sm">
                    {String(bucket.type).toLowerCase().replace(/_/g, " ")}
                  </span>
                </div>

                {/* bottom row */}
                <div className="relative z-10 flex items-end justify-between gap-3">
                  <BucketIcon className="h-8 w-8 text-white/90 drop-shadow-xs" />
                  <p className="truncate text-xl font-semibold tabular-nums tracking-tight text-white drop-shadow-xs">
                    {maskBalance(formatMoney(bucket.balance), hideBalances)}
                  </p>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}