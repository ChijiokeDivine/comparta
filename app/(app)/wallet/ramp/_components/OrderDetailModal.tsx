// app/(app)/wallet/ramp/_components/OrderDetailModal.tsx
//
// Detail dialog for a Paj bank ramp order (deposit or payout), styled to
// match TransferDetailModal on the transfers history page.
"use client";

import { useEffect, type ReactNode } from "react";
import { X } from "lucide-react";
import { StatusPill } from "@/app/components/StatusPill";
import { formatDate } from "@/app/invoices/_components/format";
import { formatNaira } from "@/lib/config/pajChains";
import { chainLabel } from "@/lib/config/clientChains";

export interface RampOrder {
  id: string;
  type: "ONRAMP" | "OFFRAMP";
  status: "INIT" | "PROCESSING" | "COMPLETED" | "ERROR";
  pajOrderId: string;
  chain: string;
  currency: string;
  tokenAmount: string | null;
  fiatAmount: string | null;
  rate: string | null;
  fee: string | null;
  recipientAddress: string | null;
  depositAddress: string | null;
  bankName: string | null;
  accountNumber: string | null;
  accountName: string | null;
  memo: string | null;
  failureReason: string | null;
  completedAt: string | null;
  createdAt: string;
}

export const RAMP_STATUS_DOT: Record<RampOrder["status"], string> = {
  INIT: "bg-amber-500",
  PROCESSING: "bg-blue-500",
  COMPLETED: "bg-emerald-500",
  ERROR: "bg-red-500",
};

export function rampStatusLabel(status: RampOrder["status"]): string {
  switch (status) {
    case "INIT":
      return "Waiting";
    case "PROCESSING":
      return "Processing";
    case "COMPLETED":
      return "Complete";
    case "ERROR":
      return "Failed";
  }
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

export default function OrderDetailModal({
  order,
  onClose,
}: {
  order: RampOrder;
  onClose: () => void;
}) {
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

  const isOnramp = order.type === "ONRAMP";
  const statusLabel = rampStatusLabel(order.status);
  const rateValue = order.rate ? Number(order.rate) : NaN;
  const feeValue = order.fee ? Number(order.fee) : NaN;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Bank transfer details"
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/30 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-[#E5E9F2] bg-white p-6 shadow-[0_24px_64px_-24px_rgba(11,30,63,0.35)] sm:p-7">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-xs text-[#7C8CA6]">
              {isOnramp ? "Bank deposit" : "Bank payout"}
            </p>
            <p className="mt-1.5 text-2xl font-semibold tracking-[-0.02em] text-[#0B1E3F] tabular-nums">
              {order.tokenAmount ? `${isOnramp ? "+" : "−"}${order.tokenAmount}` : "—"}
              <span className="ml-1.5 text-sm font-semibold text-[#7C8CA6]">
                USDC
              </span>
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
            <StatusPill value={order.status} label={statusLabel} />
          </span>
          <span className="inline-flex items-center gap-1.5 text-[11px] text-[#5B6B85] md:hidden">
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 rounded-full ${RAMP_STATUS_DOT[order.status]}`}
            />
            {statusLabel}
          </span>
        </div>

        {order.status === "ERROR" && order.failureReason ? (
          <p
            role="alert"
            className="mt-5 rounded-xl border border-red-100 bg-red-50 px-3.5 py-2.5 text-xs font-medium leading-relaxed text-red-700"
          >
            {order.failureReason}
          </p>
        ) : null}

        <dl className="mt-6 space-y-4 border-t border-[#F2F4F8] pt-6">
          <DetailRow label="Bank" value={order.bankName ?? "—"} />
          {order.accountName ? (
            <DetailRow label="Account name" value={order.accountName} />
          ) : null}
          {order.accountNumber ? (
            <DetailRow
              label="Account number"
              value={
                <span className="font-mono text-xs">{order.accountNumber}</span>
              }
            />
          ) : null}
          <DetailRow label="Fiat amount" value={formatNaira(order.fiatAmount)} />
          {Number.isFinite(rateValue) && rateValue > 0 ? (
            <DetailRow
              label="Rate"
              value={`1 USDC ≈ ${formatNaira(order.rate)}`}
            />
          ) : null}
          {Number.isFinite(feeValue) && feeValue > 0 ? (
            <DetailRow label="Fee" value={formatNaira(order.fee)} />
          ) : null}
          <DetailRow label="Chain" value={chainLabel(order.chain)} />
          <DetailRow label="Date" value={formatDate(order.createdAt)} />
          {order.completedAt ? (
            <DetailRow
              label={order.status === "COMPLETED" ? "Completed" : "Updated"}
              value={formatDate(order.completedAt)}
            />
          ) : null}
          {order.memo ? <DetailRow label="Memo" value={order.memo} /> : null}
          {order.recipientAddress ? (
            <DetailRow
              label="Recipient"
              value={
                <span className="break-all font-mono text-xs">
                  {order.recipientAddress}
                </span>
              }
            />
          ) : null}
          {order.depositAddress ? (
            <DetailRow
              label="Deposit address"
              value={
                <span className="break-all font-mono text-xs">
                  {order.depositAddress}
                </span>
              }
            />
          ) : null}
          {order.pajOrderId ? (
            <DetailRow
              label="Reference"
              value={
                <span className="break-all font-mono text-xs">
                  {order.pajOrderId}
                </span>
              }
            />
          ) : null}
        </dl>
      </div>
    </div>
  );
}
