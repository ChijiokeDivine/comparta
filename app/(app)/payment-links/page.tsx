// app/(app)/payment-links/page.tsx
"use client";

import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Link2 } from "lucide-react";
import { StatusPill } from "@/app/components/StatusPill";
import { formatDate, formatMoney } from "@/app/invoices/_components/format";

type PaymentLinkStatus = "ACTIVE" | "PAUSED" | "EXPIRED";

interface PaymentLink {
  id: string;
  slug: string;
  type: "FIXED_AMOUNT" | "OPEN_AMOUNT";
  amount: string | null;
  description: string | null;
  status: PaymentLinkStatus;
  useCount: number;
  maxUses: number | null;
  confirmedPaymentCount: number;
  totalCollected: string;
  createdAt: string;
}

const TABS = ["ALL", "ACTIVE", "PAUSED", "EXPIRED"] as const;
type PaymentLinkTab = (typeof TABS)[number];

const STATUS_LABEL: Record<PaymentLinkStatus, string> = {
  ACTIVE: "Active",
  PAUSED: "Paused",
  EXPIRED: "Expired",
};

const STATUS_DOT: Record<PaymentLinkStatus, string> = {
  ACTIVE: "bg-emerald-500",
  PAUSED: "bg-amber-500",
  EXPIRED: "bg-zinc-400",
};

const LOADING_ROWS = Array.from({ length: 5 });

function Skeleton({ className = "" }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded-lg bg-[#E5E9F2] ${className}`}
    />
  );
}

export default function PaymentLinksPage() {
  const router = useRouter();
  const [links, setLinks] = useState<PaymentLink[]>([]);
  const [tab, setTab] = useState<PaymentLinkTab>("ALL");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const params = tab === "ALL" ? "" : `?status=${tab}`;

    fetch(`/api/payment-links${params}`, { cache: "no-store" })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error ?? "Couldn't load payment links.");
        }
        return data as { paymentLinks?: PaymentLink[] };
      })
      .then((data) => {
        if (cancelled) return;
        setLinks(data.paymentLinks ?? []);
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setLinks([]);
        setError(
          err instanceof Error ? err.message : "Couldn't load payment links.",
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [tab]);

  function handleTabChange(next: PaymentLinkTab) {
    if (next === tab) return;
    setTab(next);
    setLinks([]);
    setLoading(true);
    setError(null);
  }

  const emptyMessage =
    tab === "ALL"
      ? "No payment links yet."
      : `No ${STATUS_LABEL[tab].toLowerCase()} payment links.`;

  return (
    <div className="mx-auto w-full max-w-[1000px] space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold tracking-[-0.01em] text-[#0B1E3F]">
          Payment links
        </h1>
        <Link
          href="/payment-links/new"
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
          New payment link
        </Link>
      </div>

      {error && (
        <div className="rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-[#E5E9F2] bg-white">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F2F4F8] px-5 py-4">
          <div className="flex w-fit flex-wrap gap-1 rounded-2xl bg-[#FAF9F6] p-1">
            {TABS.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={tab === option}
                onClick={() => handleTabChange(option)}
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                  tab === option
                    ? "bg-[#2A5CE6] text-white"
                    : "text-[#3E4A6B] hover:bg-white"
                }`}
              >
                {option === "ALL" ? "All" : STATUS_LABEL[option]}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto" aria-busy={loading}>
          <table className="w-full min-w-[860px] border-collapse text-left">
            <caption className="sr-only">Payment links</caption>
            <thead>
              <tr className="border-b border-[#F2F4F8]">
                <th
                  scope="col"
                  className="px-5 py-3 text-[11px] font-medium text-[#7C8CA6]"
                >
                  Link
                </th>
                <th
                  scope="col"
                  className="px-4 py-3 text-[11px] font-medium text-[#7C8CA6]"
                >
                  Status
                </th>
                <th
                  scope="col"
                  className="px-4 py-3 text-right text-[11px] font-medium text-[#7C8CA6]"
                >
                  Amount
                </th>
                <th
                  scope="col"
                  className="px-4 py-3 text-right text-[11px] font-medium text-[#7C8CA6]"
                >
                  Collected
                </th>
                <th
                  scope="col"
                  className="px-4 py-3 text-right text-[11px] font-medium text-[#7C8CA6]"
                >
                  Payments
                </th>
                <th
                  scope="col"
                  className="px-5 py-3 text-right text-[11px] font-medium text-[#7C8CA6]"
                >
                  Created
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2F4F8]">
              {loading && links.length === 0
                ? LOADING_ROWS.map((_, index) => (
                    <tr key={index} aria-hidden="true">
                      <td className="px-5 py-4">
                        <div className="flex items-center gap-3">
                          <Skeleton className="h-8 w-8 shrink-0 rounded-full" />
                          <div className="space-y-2">
                            <Skeleton className="h-3 w-36" />
                            <Skeleton className="h-2.5 w-24" />
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-4">
                        <Skeleton className="h-5 w-16 rounded-full" />
                      </td>
                      <td className="px-4 py-4">
                        <div className="flex justify-end">
                          <Skeleton className="h-3 w-14" />
                        </div>
                      </td>
                      <td className="px-4 py-4">
                        <div className="flex justify-end">
                          <Skeleton className="h-3 w-16" />
                        </div>
                      </td>
                      <td className="px-4 py-4">
                        <div className="flex justify-end">
                          <Skeleton className="h-3 w-6" />
                        </div>
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex justify-end">
                          <Skeleton className="h-3 w-16" />
                        </div>
                      </td>
                    </tr>
                  ))
                : links.map((link) => {
                const statusLabel = STATUS_LABEL[link.status];
                const hasCollected = Number(link.totalCollected) > 0;
                return (
                  <tr
                    key={link.id}
                    onClick={() => router.push(`/payment-links/${link.id}`)}
                    className="group cursor-pointer transition-colors hover:bg-[#F7F8FB]"
                  >
                    <td className="px-5 py-4">
                      <Link
                        href={`/payment-links/${link.id}`}
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex min-w-0 items-center gap-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B1E3F]"
                      >
                        <span
                          aria-hidden="true"
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#F2F4F8] text-[#4B5B76]"
                        >
                          <Link2 className="h-3.5 w-3.5" strokeWidth={1.9} />
                        </span>
                        <span className="min-w-0">
                          <span className="block max-w-[260px] truncate text-xs font-medium text-[#0B1E3F] underline-offset-4 group-hover:underline md:text-[13px]">
                            {link.description?.trim() || "Payment link"}
                          </span>
                          <span className="mt-0.5 block truncate font-mono text-[11px] text-[#7C8CA6]">
                            /pay/{link.slug}
                          </span>
                        </span>
                      </Link>
                    </td>
                    <td className="whitespace-nowrap px-4 py-4">
                      <span className="hidden md:inline-flex">
                        <StatusPill value={link.status} label={statusLabel} />
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-[11px] text-[#5B6B85] md:hidden">
                        <span
                          aria-hidden="true"
                          className={`h-1.5 w-1.5 rounded-full ${STATUS_DOT[link.status]}`}
                        />
                        {statusLabel}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-4 text-right text-xs font-semibold text-[#0B1E3F] tabular-nums md:text-[13px]">
                      {link.amount ? (
                        <span className="inline-flex items-center justify-end gap-1.5">
                          <Image
                            src="/usdc.png"
                            alt="USDC"
                            width={13}
                            height={13}
                            className="rounded-full"
                          />
                          {formatMoney(link.amount)}
                        </span>
                      ) : (
                        <span className="text-[11px] font-medium text-[#5B6B85] md:text-xs">
                          Open amount
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-4 text-right text-xs font-semibold text-[#0B1E3F] tabular-nums md:text-[13px]">
                      {hasCollected ? (
                        <span className="inline-flex items-center justify-end gap-1.5">
                          <Image
                            src="/usdc.png"
                            alt="USDC"
                            width={13}
                            height={13}
                            className="rounded-full"
                          />
                          {formatMoney(link.totalCollected)}
                        </span>
                      ) : (
                        <span className="font-normal text-[#7C8CA6]">—</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-4 text-right text-[11px] text-[#5B6B85] tabular-nums md:text-xs">
                      {link.confirmedPaymentCount}
                    </td>
                    <td className="whitespace-nowrap px-5 py-4 text-right text-[11px] text-[#5B6B85]">
                      {formatDate(link.createdAt)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {!loading && links.length === 0 && (
          <div className="flex min-h-[220px] items-center justify-center px-5 py-14 text-center">
            <p className="text-[13px] text-[#7C8CA6]">{emptyMessage}</p>
          </div>
        )}
      </div>
    </div>
  );
}
