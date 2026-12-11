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
      ["#9CCBFF", 70, 75, 55],
      ["#1B5BFF", 10, 10, 60],
      ["#6FB1FF", 90, 20, 45],
    ],
  },
  // sunset (red / orange / green)
  {
    base: "#FF8A6B",
    spots: [
      ["#FF5F6D", 10, 5, 55],
      ["#FFC46B", 85, 35, 45],
      ["#3CCB7F", 20, 95, 55],
      ["#4C8DFF", 95, 90, 40],
    ],
  },
  // graphite
  {
    base: "#151515",
    spots: [
      ["#4A4A4A", 80, 15, 55],
      ["#2B2B2B", 15, 90, 60],
      ["#6B6B6B", 95, 95, 35],
    ],
  },
  // silver
  {
    base: "#8E8E93",
    spots: [
      ["#D4D4D8", 85, 10, 55],
      ["#5F5F66", 10, 85, 60],
      ["#B8B8BE", 60, 60, 35],
    ],
  },
  // violet
  {
    base: "#6D4AFF",
    spots: [
      ["#C4A8FF", 80, 80, 50],
      ["#3A21C9", 10, 10, 60],
      ["#FF8AD8", 95, 15, 40],
    ],
  },
  // emerald
  {
    base: "#0FA678",
    spots: [
      ["#7CF0C0", 75, 80, 50],
      ["#046B4C", 10, 10, 60],
      ["#B5F25C", 95, 15, 35],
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
    ...p.spots.map(([c, x, y, s]) => `radial-gradient(circle at ${x}% ${y}%, ${c} 0%, transparent ${s}%)`),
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
            <Link href="/buckets/new" className="text-[#2A5CE6] font-medium hover:underline">
              Create your first one
            </Link>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {buckets.map((bucket) => {
            const palette = paletteFor(String(bucket.type));

            return (
              <Link
                key={bucket.id}
                href={`/buckets/${bucket.id}`}
                className="group relative flex min-h-[150px] flex-col justify-between overflow-hidden rounded-2xl p-4 text-white transition-transform duration-200 hover:-translate-y-0.5 hover:shadow-lg"
                style={{ background: paletteBackground(palette) }}
              >
                {/* grain overlay */}
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-0 opacity-40 transition-opacity duration-200 group-hover:opacity-50"
                  style={{
                    backgroundImage: NOISE_URL,
                    backgroundSize: "160px 160px",
                    mixBlendMode: "overlay",
                  }}
                />

                {/* top row */}
                <div className="relative z-10 flex items-start justify-between gap-3">
                  <p className="truncate text-sm font-medium text-white/90">{bucket.name}</p>
                  <span className="shrink-0 rounded-full bg-white/20 px-2 py-0.5 text-[11px] font-medium capitalize text-white backdrop-blur-sm">
                    {String(bucket.type).toLowerCase().replace(/_/g, " ")}
                  </span>
                </div>

                {/* bottom row */}
                <div className="relative z-10 flex items-end justify-between gap-3">
                  <BucketIcon className="h-8 w-8 text-white/90" />
                  <p className="truncate text-xl font-semibold tabular-nums drop-shadow-sm">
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