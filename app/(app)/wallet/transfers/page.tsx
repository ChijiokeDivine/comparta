// app/(app)/wallet/transfers/page.tsx
"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, Search } from "lucide-react";
import { StatusPill } from "@/app/components/StatusPill";
import { formatMoney, formatDate } from "@/app/invoices/_components/format";
import TransactionCategoryTag, {
  type CategoryOption,
} from "./_components/TransactionCategoryTag";
import TransferDetailModal, {
  type TransferRecord,
} from "./_components/TransferDetailModal";

type Transaction = TransferRecord;

const STATUS_OPTIONS = ["ALL", "PENDING", "CONFIRMED", "FAILED"] as const;
const DIRECTION_OPTIONS = ["ALL", "IN", "OUT"] as const;

const STATUS_DOT: Record<Transaction["status"], string> = {
  PENDING: "bg-amber-500",
  CONFIRMED: "bg-emerald-500",
  FAILED: "bg-red-500",
};

const filterClass =
  "h-8 rounded-lg border border-[#E5E9F2] bg-white px-2.5 text-xs text-[#3E4A6B] outline-none transition-colors focus:border-[#0B1E3F]";

export default function TransfersListPage() {
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/insights/categories", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (body?.categories) setCategories(body.categories);
      })
      .catch(() => {});
  }, []);

  const [direction, setDirection] = useState<(typeof DIRECTION_OPTIONS)[number]>("ALL");
  const [status, setStatus] = useState<(typeof STATUS_OPTIONS)[number]>("ALL");
  const [counterparty, setCounterparty] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const closeModal = useCallback(() => setSelectedId(null), []);
  const addCategory = useCallback((category: CategoryOption) => {
    setCategories((prev) =>
      prev.some((c) => c.id === category.id) ? prev : [...prev, category]
    );
  }, []);

  const fetchPage = useCallback(
    async (cursor: string | null, replace: boolean) => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ limit: "25" });
        if (direction !== "ALL") params.set("direction", direction);
        if (counterparty.trim()) params.set("counterparty", counterparty.trim());
        if (cursor) params.set("cursor", cursor);

        const res = await fetch(`/api/transfers?${params.toString()}`);
        const data = await res.json();
        if (!res.ok) {
          setError(data.error ?? "Failed to load transfers");
          return;
        }
        setTransactions((prev) => (replace ? data.transactions : [...prev, ...data.transactions]));
        setNextCursor(data.nextCursor);
      } catch {
        setError("Failed to load transfers");
      } finally {
        setLoading(false);
      }
    },
    [direction, counterparty]
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void fetchPage(null, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [direction, counterparty]);

  // Status has no server-side filter param on GET /api/transfers today -
  // filtered client-side over whatever page(s) have been loaded so far.
  const visible = status === "ALL" ? transactions : transactions.filter((t) => t.status === status);
  const selected = selectedId
    ? transactions.find((t) => t.id === selectedId) ?? null
    : null;

  return (
    <div className="mx-auto w-full max-w-[1000px] space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold tracking-[-0.01em] text-[#0B1E3F]">
          Transfers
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
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Direction"
              value={direction}
              onChange={(e) => setDirection(e.target.value as typeof direction)}
              className={filterClass}
            >
              {DIRECTION_OPTIONS.map((d) => (
                <option key={d} value={d}>
                  {d === "ALL" ? "All directions" : d === "IN" ? "Received" : "Sent"}
                </option>
              ))}
            </select>
            <select
              aria-label="Status"
              value={status}
              onChange={(e) => setStatus(e.target.value as typeof status)}
              className={filterClass}
            >
              {STATUS_OPTIONS.map((s) => (
                <option key={s} value={s}>
                  {s === "ALL" ? "All statuses" : s}
                </option>
              ))}
            </select>
          </div>

          <div className="relative w-full sm:w-60">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#7C8CA6]"
            />
            <input
              type="text"
              value={counterparty}
              onChange={(e) => setCounterparty(e.target.value)}
              placeholder="Search counterparty"
              className="h-8 w-full rounded-lg border border-[#E5E9F2] bg-[#F7F8FB] pl-8 pr-3 text-xs text-[#0B1E3F] outline-none transition-colors placeholder:text-[#A0AEC0] focus:border-[#0B1E3F] focus:bg-white"
            />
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
                  Counterparty
                </th>
                <th
                  scope="col"
                  className="px-4 py-3 text-[11px] font-medium text-[#7C8CA6]"
                >
                  Direction
                </th>
                <th
                  scope="col"
                  className="px-4 py-3 text-[11px] font-medium text-[#7C8CA6]"
                >
                  Status
                </th>
                <th
                  scope="col"
                  className="px-4 py-3 text-[11px] font-medium text-[#7C8CA6]"
                >
                  Tag
                </th>
                <th
                  scope="col"
                  className="px-4 py-3 text-right text-[11px] font-medium text-[#7C8CA6]"
                >
                  Amount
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
              {visible.map((tx) => {
                const isIn = tx.direction === "IN";
                const Icon = isIn ? ArrowDownLeft : ArrowUpRight;
                return (
                  <tr
                    key={tx.id}
                    onClick={() => setSelectedId(tx.id)}
                    className="cursor-pointer transition-colors hover:bg-[#F7F8FB]"
                  >
                    <td className="px-5 py-3.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedId(tx.id);
                        }}
                        className="group inline-flex items-center gap-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B1E3F]"
                      >
                        <span
                          aria-hidden="true"
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#F2F4F8] text-[#4B5B76]"
                        >
                          <Icon className="h-3.5 w-3.5" strokeWidth={1.9} />
                        </span>
                        <span className="truncate font-mono text-xs font-medium text-[#0B1E3F] underline-offset-4 group-hover:underline md:text-[13px]">
                          {tx.counterpartyAddress.slice(0, 8)}…{tx.counterpartyAddress.slice(-4)}
                        </span>
                      </button>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5">
                      <span className="inline-flex items-center rounded-full bg-[#F2F4F8] px-2 py-0.5 text-[10px] font-medium text-[#5B6B85]">
                        {isIn ? "Received" : "Sent"}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5">
                      <span className="hidden md:inline-flex">
                        <StatusPill value={tx.status} />
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-[11px] text-[#5B6B85] md:hidden">
                        <span
                          aria-hidden="true"
                          className={`h-1.5 w-1.5 rounded-full ${STATUS_DOT[tx.status]}`}
                        />
                        {tx.status}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5">
                      <TransactionCategoryTag
                        key={`${tx.id}:${tx.category?.id ?? "untagged"}`}
                        transactionId={tx.id}
                        category={tx.category}
                        categories={categories}
                        onChanged={(category) =>
                          setTransactions((prev) =>
                            prev.map((t) => (t.id === tx.id ? { ...t, category } : t))
                          )
                        }
                        onCategoryCreated={addCategory}
                      />
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-right text-xs font-semibold text-[#0B1E3F] tabular-nums md:text-[13px]">
                      {formatMoney(tx.amount)}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3.5 text-right text-[11px] text-[#5B6B85]">
                      {formatDate(tx.createdAt)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {visible.length === 0 && (
          <div className="flex min-h-[220px] items-center justify-center px-5 py-14 text-center">
            <p className="text-[13px] text-[#7C8CA6]">
              {loading ? "Loading…" : "No transfers found."}
            </p>
          </div>
        )}
      </div>

      {nextCursor && (
        <div className="text-center">
          <button
            onClick={() => fetchPage(nextCursor, false)}
            disabled={loading}
            className="btn-3d btn-3d--sm btn-3d--neutral"
          >
            {loading ? "Loading…" : "Load more"}
          </button>
        </div>
      )}

      {selected ? (
        <TransferDetailModal
          key={selected.id}
          transaction={selected}
          categories={categories}
          onClose={closeModal}
          onCategoryChanged={(category) =>
            setTransactions((prev) =>
              prev.map((t) => (t.id === selected.id ? { ...t, category } : t))
            )
          }
          onCategoryCreated={addCategory}
        />
      ) : null}
    </div>
  );
}
