// app/(app)/invoices/page.tsx
"use client";

import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ReceiptText } from "lucide-react";
import { StatusPill } from "@/app/components/StatusPill";
import {
  STATUS_LABEL,
  formatDate,
  formatMoney,
  type InvoiceStatus,
} from "@/app/invoices/_components/format";

interface Invoice {
  id: string;
  recipientIdentifier: string;
  recipientEmail: string | null;
  total: string;
  currency: string;
  status: InvoiceStatus;
  dueDate: string;
  createdAt: string;
}

type InvoiceTab = InvoiceStatus | "ALL";

const TABS: InvoiceTab[] = [
  "ALL",
  "DRAFT",
  "SENT",
  "VIEWED",
  "PAID",
  "OVERDUE",
  "VOID",
];

const STATUS_DOT: Record<InvoiceStatus, string> = {
  DRAFT: "bg-zinc-400",
  SENT: "bg-blue-500",
  VIEWED: "bg-indigo-500",
  PAID: "bg-emerald-500",
  OVERDUE: "bg-red-500",
  VOID: "bg-zinc-400",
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

function invoiceNumber(id: string): string {
  return `INV-${id.slice(-6).toUpperCase()}`;
}

export default function InvoicesPage() {
  const router = useRouter();
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [tab, setTab] = useState<InvoiceTab>("ALL");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const params = tab === "ALL" ? "" : `?status=${tab}`;

    fetch(`/api/invoices${params}`, { cache: "no-store" })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error ?? "Couldn't load invoices.");
        }
        return data as { invoices?: Invoice[] };
      })
      .then((data) => {
        if (cancelled) return;
        setInvoices(data.invoices ?? []);
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setInvoices([]);
        setError(err instanceof Error ? err.message : "Couldn't load invoices.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [tab]);

  function handleTabChange(next: InvoiceTab) {
    if (next === tab) return;
    setTab(next);
    setInvoices([]);
    setLoading(true);
    setError(null);
  }

  const emptyMessage =
    tab === "ALL"
      ? "No invoices yet."
      : `No ${STATUS_LABEL[tab].toLowerCase()} invoices.`;

  return (
    <div className="mx-auto w-full max-w-[1000px] space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold tracking-[-0.01em] text-[#0B1E3F]">
          Invoices
        </h1>
        <Link
          href="/invoices/new"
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
          New invoice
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
          <table className="w-full min-w-[820px] border-collapse text-left">
            <caption className="sr-only">Invoices</caption>
            <thead>
              <tr className="border-b border-[#F2F4F8]">
                <th
                  scope="col"
                  className="px-5 py-3 text-[11px] font-medium text-[#7C8CA6]"
                >
                  Invoice
                </th>
                <th
                  scope="col"
                  className="px-4 py-3 text-[11px] font-medium text-[#7C8CA6]"
                >
                  Recipient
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
                  Due
                </th>
                <th
                  scope="col"
                  className="px-5 py-3 text-right text-[11px] font-medium text-[#7C8CA6]"
                >
                  Issued
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2F4F8]">
              {loading && invoices.length === 0
                ? LOADING_ROWS.map((_, index) => (
                    <tr key={index} aria-hidden="true">
                      <td className="px-5 py-4">
                        <div className="flex items-center gap-3">
                          <Skeleton className="h-8 w-8 shrink-0 rounded-full" />
                          <Skeleton className="h-3 w-24" />
                        </div>
                      </td>
                      <td className="px-4 py-4">
                        <div className="space-y-2">
                          <Skeleton className="h-3 w-32" />
                          <Skeleton className="h-2.5 w-24" />
                        </div>
                      </td>
                      <td className="px-4 py-4">
                        <Skeleton className="h-5 w-16 rounded-full" />
                      </td>
                      <td className="px-4 py-4">
                        <div className="flex justify-end">
                          <Skeleton className="h-3 w-16" />
                        </div>
                      </td>
                      <td className="px-4 py-4">
                        <div className="flex justify-end">
                          <Skeleton className="h-3 w-16" />
                        </div>
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex justify-end">
                          <Skeleton className="h-3 w-16" />
                        </div>
                      </td>
                    </tr>
                  ))
                : invoices.map((inv) => {
                const statusLabel = STATUS_LABEL[inv.status];
                return (
                  <tr
                    key={inv.id}
                    onClick={() => router.push(`/invoices/${inv.id}`)}
                    className="group cursor-pointer transition-colors hover:bg-[#F7F8FB]"
                  >
                    <td className="px-5 py-4">
                      <Link
                        href={`/invoices/${inv.id}`}
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex items-center gap-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B1E3F]"
                      >
                        <span
                          aria-hidden="true"
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#F2F4F8] text-[#4B5B76]"
                        >
                          <ReceiptText className="h-3.5 w-3.5" strokeWidth={1.9} />
                        </span>
                        <span className="whitespace-nowrap font-mono text-xs font-medium text-[#0B1E3F] underline-offset-4 group-hover:underline md:text-[13px]">
                          {invoiceNumber(inv.id)}
                        </span>
                      </Link>
                    </td>
                    <td className="px-4 py-4">
                      <div className="max-w-[200px]">
                        <p
                          title={inv.recipientIdentifier}
                          className="truncate whitespace-nowrap text-xs font-medium text-[#0B1E3F] md:text-[13px]"
                        >
                          {inv.recipientIdentifier}
                        </p>
                        {inv.recipientEmail &&
                          inv.recipientEmail !== inv.recipientIdentifier && (
                            <p
                              title={inv.recipientEmail}
                              className="mt-0.5 truncate whitespace-nowrap text-[11px] text-[#7C8CA6]"
                            >
                              {inv.recipientEmail}
                            </p>
                          )}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-4">
                      <span className="hidden md:inline-flex">
                        <StatusPill value={inv.status} label={statusLabel} />
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-[11px] text-[#5B6B85] md:hidden">
                        <span
                          aria-hidden="true"
                          className={`h-1.5 w-1.5 rounded-full ${STATUS_DOT[inv.status]}`}
                        />
                        {statusLabel}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-4 text-right text-xs font-semibold text-[#0B1E3F] tabular-nums md:text-[13px]">
                      <span className="inline-flex items-center justify-end gap-1.5">
                        <Image
                          src="/usdc.png"
                          alt="USDC"
                          width={13}
                          height={13}
                          className="rounded-full"
                        />
                        {formatMoney(inv.total)}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-4 text-right text-[11px] text-[#5B6B85] md:text-xs">
                      {formatDate(inv.dueDate)}
                    </td>
                    <td className="whitespace-nowrap px-5 py-4 text-right text-[11px] text-[#5B6B85]">
                      {formatDate(inv.createdAt)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {!loading && invoices.length === 0 && (
          <div className="flex min-h-[220px] items-center justify-center px-5 py-14 text-center">
            <p className="text-[13px] text-[#7C8CA6]">{emptyMessage}</p>
          </div>
        )}
      </div>
    </div>
  );
}
