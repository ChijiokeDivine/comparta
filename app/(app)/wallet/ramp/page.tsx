// app/(app)/wallet/ramp/page.tsx
//
// Bank transfer history: every Paj onramp/offramp order for the org, shown
// as a minimal data table matching the transfers history page. Polls the
// server while an order is still INIT/PROCESSING so a missed webhook never
// leaves the list stale. Clicking a row opens the order detail modal.

"use client";

import Link from "next/link";
import Image from "next/image";
import { useCallback, useEffect, useState } from "react";
import { ArrowDownLeft, ArrowUpRight } from "lucide-react";
import { StatusPill } from "@/app/components/StatusPill";
import { formatDate } from "@/app/invoices/_components/format";
import { formatNaira, maskAccountNumber } from "@/lib/config/pajChains";
import OrderDetailModal, {
  RAMP_STATUS_DOT,
  rampStatusLabel,
  type RampOrder,
} from "./_components/OrderDetailModal";

type Filter = "ALL" | "ONRAMP" | "OFFRAMP";

const FILTERS: Array<{ value: Filter; label: string }> = [
  { value: "ALL", label: "All" },
  { value: "ONRAMP", label: "Deposits" },
  { value: "OFFRAMP", label: "Payouts" },
];

export default function BankTransfersPage() {
  const [orders, setOrders] = useState<RampOrder[]>([]);
  const [filter, setFilter] = useState<Filter>("ALL");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const closeModal = useCallback(() => setSelectedId(null), []);

  // Pure fetch helper: no state updates here, so effects below never call
  // setState synchronously (react-hooks/set-state-in-effect).
  const fetchOrders = useCallback(async (activeFilter: Filter) => {
    const params = new URLSearchParams({ sync: "1" });
    if (activeFilter !== "ALL") params.set("type", activeFilter);
    const res = await fetch(`/api/paj/orders?${params.toString()}`, {
      cache: "no-store",
    });
    const data = await res.json();
    return { ok: res.ok, data };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchOrders(filter)
      .then(({ ok, data }) => {
        if (cancelled) return;
        if (!ok) {
          setError(data.error ?? "Couldn't load bank transfers.");
          return;
        }
        setOrders(data.orders ?? []);
        setError(null);
      })
      .catch(() => {
        if (!cancelled) setError("Couldn't load bank transfers.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filter, fetchOrders]);

  const hasActive = orders.some(
    (order) => order.status === "INIT" || order.status === "PROCESSING"
  );

  useEffect(() => {
    if (!hasActive) return;
    const timer = setInterval(() => {
      fetchOrders(filter)
        .then(({ ok, data }) => {
          if (ok) setOrders(data.orders ?? []);
        })
        .catch(() => {
          // Transient - the next tick retries.
        });
    }, 8000);
    return () => clearInterval(timer);
  }, [hasActive, filter, fetchOrders]);

  const selected = selectedId
    ? orders.find((order) => order.id === selectedId) ?? null
    : null;

  return (
    <div className="mx-auto w-full max-w-[1000px] space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold tracking-[-0.01em] text-[#0B1E3F]">
          Bank transfers
        </h1>
        <Link
          href="/wallet/transfer"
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
          New transfer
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
          <div className="flex gap-1.5 rounded-full bg-[#FAF9F6] p-1 w-fit">
            {FILTERS.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => {
                  if (option.value === filter) return;
                  setOrders([]);
                  setFilter(option.value);
                  setLoading(true);
                  setError(null);
                  setSelectedId(null);
                }}
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                  filter === option.value
                    ? "bg-[#2A5CE6] text-white"
                    : "text-[#3E4A6B] hover:bg-white"
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] border-collapse text-left">
            <thead>
              <tr className="border-b border-[#F2F4F8]">
                <th
                  scope="col"
                  className="px-5 py-3 text-[11px] font-medium text-[#7C8CA6]"
                >
                  Type
                </th>
                <th
                  scope="col"
                  className="px-4 py-3 text-[11px] font-medium text-[#7C8CA6]"
                >
                  Bank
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
                  Fiat
                </th>
                <th
                  scope="col"
                  className="px-5 py-3 text-right text-[11px] font-medium text-[#7C8CA6]"
                >
                  Date
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2F4F8]">
              {orders.map((order) => {
                const isOnramp = order.type === "ONRAMP";
                const Icon = isOnramp ? ArrowDownLeft : ArrowUpRight;
                const statusLabel = rampStatusLabel(order.status);
                return (
                  <tr
                    key={order.id}
                    onClick={() => setSelectedId(order.id)}
                    className="cursor-pointer transition-colors hover:bg-[#F7F8FB]"
                  >
                    <td className="px-5 py-3.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedId(order.id);
                        }}
                        className="group inline-flex items-center gap-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B1E3F]"
                      >
                        <span
                          aria-hidden="true"
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#F2F4F8] text-[#4B5B76]"
                        >
                          <Icon className="h-3.5 w-3.5" strokeWidth={1.9} />
                        </span>
                        <span className="whitespace-nowrap text-xs font-medium text-[#0B1E3F] underline-offset-4 group-hover:underline md:text-[13px]">
                          {isOnramp ? "Bank deposit" : "Bank payout"}
                        </span>
                      </button>
                    </td>
                    <td className="px-4 py-3.5">
                      <p className="whitespace-nowrap text-xs font-medium text-[#0B1E3F] md:text-[13px]">
                        {order.bankName ?? "Nigerian bank"}
                      </p>
                      {order.accountNumber ? (
                        <p className="mt-0.5 whitespace-nowrap font-mono text-[11px] text-[#7C8CA6]">
                          {isOnramp
                            ? order.accountNumber
                            : maskAccountNumber(order.accountNumber)}
                        </p>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5">
                      <span className="hidden md:inline-flex">
                        <StatusPill value={order.status} label={statusLabel} />
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-[11px] text-[#5B6B85] md:hidden">
                        <span
                          aria-hidden="true"
                          className={`h-1.5 w-1.5 rounded-full ${RAMP_STATUS_DOT[order.status]}`}
                        />
                        {statusLabel}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-right text-xs font-semibold text-[#0B1E3F] tabular-nums md:text-[13px]">
                      <span className="inline-flex items-center justify-end gap-1.5">
                        <Image
                          src="/usdc.png"
                          alt=""
                          width={13}
                          height={13}
                          className="rounded-full"
                        />
                        {order.tokenAmount
                          ? `${isOnramp ? "+" : "−"}${order.tokenAmount}`
                          : "—"}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-right text-[11px] text-[#5B6B85] tabular-nums md:text-xs">
                      {formatNaira(order.fiatAmount)}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3.5 text-right text-[11px] text-[#5B6B85]">
                      {formatDate(order.createdAt)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {orders.length === 0 && (
          <div className="flex min-h-[220px] items-center justify-center px-5 py-14 text-center">
            <p className="text-[13px] text-[#7C8CA6]">
              {loading ? "Loading…" : "No bank transfers found."}
            </p>
          </div>
        )}
      </div>

      {selected ? (
        <OrderDetailModal
          key={selected.id}
          order={selected}
          onClose={closeModal}
        />
      ) : null}
    </div>
  );
}
