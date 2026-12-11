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

const PALETTES: Palette[] = [
  // blue
  {
    base: "#2F7BFF",
    spots: [
      ["#9CCBFF", 72, 76, 55],
      ["#1B5BFF", 12, 12, 60],
      ["#6FB1FF", 88, 20, 45],
    ],
  },
  // sunset (red / orange / green)
  {
    base: "#F27D63",
    spots: [
      ["#FF5F6D", 10, 8, 52],
      ["#FFC46B", 85, 34, 45],
      ["#3CCB7F", 20, 92, 52],
      ["#4C8DFF", 94, 88, 40],
    ],
  },
  // graphite
  {
    base: "#18181B",
    spots: [
      ["#52525B", 82, 16, 52],
      ["#27272A", 14, 88, 58],
      ["#71717A", 92, 92, 35],
    ],
  },
  // slate / steel
  {
    base: "#64748B",
    spots: [
      ["#CBD5E1", 84, 14, 52],
      ["#334155", 12, 86, 58],
      ["#94A3B8", 64, 62, 36],
    ],
  },
  // violet
  {
    base: "#6D4AFF",
    spots: [
      ["#C4A8FF", 78, 78, 50],
      ["#3A21C9", 10, 10, 60],
      ["#FF8AD8", 92, 16, 40],
    ],
  },
  // emerald
  {
    base: "#0FA678",
    spots: [
      ["#7CF0C0", 76, 78, 50],
      ["#046B4C", 10, 10, 60],
      ["#A3E635", 92, 16, 35],
    ],
  },
];

function hash(str: string) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
  return h;
}

function paletteFor(key: string) {
  return PALETTES[hash(key) % PALETTES.length];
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
            const palette = paletteFor(`${bucket.id}:${String(bucket.type)}`);

            return (
              <Link
                key={bucket.id}
                href={`/buckets/${bucket.id}`}
                className="group relative flex min-h-[150px] flex-col justify-between overflow-hidden rounded-xl p-4 text-white  transition-all duration-200 hover:-translate-y-0.5 "
                style={{ background: paletteBackground(palette) }}
              >
                {/* subtle dark scrim for consistent text contrast */}
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/10 via-transparent to-black/20"
                />

                {/* grain overlay */}
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-0 opacity-30 transition-opacity duration-200 group-hover:opacity-40"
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
                  <span className="shrink-0 rounded-full border border-white/15 bg-black/30 px-2.5 py-0.5 text-[11px] font-medium capitalize text-white/95 backdrop-blur-sm">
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