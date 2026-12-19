// app/(app)/wallet/transfers/_components/TransferDetailModal.tsx
"use client";

import { useEffect, type ReactNode } from "react";
import { X } from "lucide-react";
import { StatusPill } from "@/app/components/StatusPill";
import { formatMoney, formatDate } from "@/app/invoices/_components/format";
import TransactionCategoryTag, {
  type CategoryOption,
} from "./TransactionCategoryTag";

export interface TransferRecord {
  id: string;
  direction: "IN" | "OUT";
  status: "PENDING" | "CONFIRMED" | "FAILED";
  amount: string;
  counterpartyAddress: string;
  category: CategoryOption | null;
  createdAt: string;
  confirmedAt: string | null;
  chain: string;
  txHash: string | null;
  memo: string | null;
}

const STATUS_DOT: Record<TransferRecord["status"], string> = {
  PENDING: "bg-amber-500",
  CONFIRMED: "bg-emerald-500",
  FAILED: "bg-red-500",
};

interface Props {
  transaction: TransferRecord;
  categories: CategoryOption[];
  onClose: () => void;
  onCategoryChanged: (category: CategoryOption) => void;
  onCategoryCreated?: (category: CategoryOption) => void;
}

function DetailRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-6">
      <dt className="shrink-0 pt-0.5 text-xs text-[#7C8CA6]">{label}</dt>
      <dd className="min-w-0 break-words text-right text-[13px] text-[#0B1E3F]">
        {value}
      </dd>
    </div>
  );
}

export default function TransferDetailModal({
  transaction: tx,
  categories,
  onClose,
  onCategoryChanged,
  onCategoryCreated,
}: Props) {
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", handleKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose]);

  const isIn = tx.direction === "IN";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Transfer details"
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/30 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-[#E5E9F2] bg-white p-6 shadow-[0_24px_64px_-24px_rgba(11,30,63,0.35)] sm:p-7">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-xs text-[#7C8CA6]">
              {isIn ? "Received" : "Sent"}
            </p>
            <p className="mt-1.5 text-2xl font-semibold tracking-[-0.02em] text-[#0B1E3F] tabular-nums">
              {formatMoney(tx.amount)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="-mr-1 -mt-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#7C8CA6] transition-colors hover:bg-[#F2F4F8] hover:text-[#0B1E3F] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B1E3F]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-3">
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
        </div>

        <dl className="mt-6 space-y-4 border-t border-[#F2F4F8] pt-6">
          <DetailRow
            label="Counterparty"
            value={
              <span className="break-all font-mono text-xs">
                {tx.counterpartyAddress}
              </span>
            }
          />
          <DetailRow label="Date" value={formatDate(tx.createdAt)} />
          {tx.confirmedAt ? (
            <DetailRow label="Confirmed" value={formatDate(tx.confirmedAt)} />
          ) : null}
          <DetailRow label="Chain" value={tx.chain.replace(/_/g, " ")} />
          {tx.memo ? <DetailRow label="Memo" value={tx.memo} /> : null}
          {tx.txHash ? (
            <DetailRow
              label="Tx hash"
              value={
                <span className="break-all font-mono text-xs">{tx.txHash}</span>
              }
            />
          ) : null}
          <div className="flex items-start justify-between gap-6">
            <dt className="shrink-0 pt-1.5 text-xs text-[#7C8CA6]">Tag</dt>
            <dd className="min-w-0 text-right">
              <TransactionCategoryTag
                key={`${tx.id}:${tx.category?.id ?? "untagged"}`}
                transactionId={tx.id}
                category={tx.category}
                categories={categories}
                onChanged={onCategoryChanged}
                onCategoryCreated={onCategoryCreated}
              />
            </dd>
          </div>
        </dl>
      </div>
    </div>
  );
}
