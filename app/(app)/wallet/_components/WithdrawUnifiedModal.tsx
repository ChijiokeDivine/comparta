"use client";

// app/(app)/wallet/_components/WithdrawUnifiedModal.tsx
//
// Withdraw from Circle Gateway's Unified Balance back onto Arc and into a
// bucket. The Gateway fee comes out of Unified Balance, so the bucket is
// credited exactly the amount entered.

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { X, Check, ArrowDownToLine, Loader2 } from "lucide-react";
import { SETTLEMENT_EXPLORER_URL } from "@/lib/config/clientChains";

const emptySubscribe = () => () => {};
const FEE_HEADROOM = 1; // conservative USDC buffer for Gateway's fee on Max

interface Bucket {
  id: string;
  name: string;
  balance: string;
}

interface WithdrawUnifiedModalProps {
  open: boolean;
  onClose: () => void;
  buckets: Bucket[];
  confirmed: string;
}

export default function WithdrawUnifiedModal({
  open,
  onClose,
  buckets,
  confirmed,
}: WithdrawUnifiedModalProps) {
  const router = useRouter();
  const mounted = useSyncExternalStore(emptySubscribe, () => true, () => false);

  const [available, setAvailable] = useState(confirmed);
  const [amount, setAmount] = useState("");
  const [bucketId, setBucketId] = useState(buckets[0]?.id ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ txHash: string; amount: string } | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());

  const handleClose = useCallback(() => {
    if (submitting) return;
    setAmount("");
    setError(null);
    setResult(null);
    setSubmitting(false);
    setAvailable(confirmed);
    setIdempotencyKey(crypto.randomUUID());
    onClose();
  }, [onClose, confirmed, submitting]);

  useEffect(() => {
    if (!open) return;
    fetch("/api/wallet/unified-balance")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.totalConfirmed) setAvailable(data.totalConfirmed);
      })
      .catch(() => {});
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) handleClose();
    };
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, submitting, handleClose]);

  if (!open || !mounted) return null;

  const numericAvailable = Number.parseFloat(available) || 0;
  const maxWithdrawable = Math.max(0, numericAvailable - FEE_HEADROOM);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const value = amount.trim();
    if (!/^\d+(\.\d{1,6})?$/.test(value) || Number(value) <= 0) {
      setError("Enter a valid USDC amount.");
      return;
    }
    if (!bucketId) {
      setError("Select a bucket.");
      return;
    }
    if (Number(value) > numericAvailable) {
      setError("Amount exceeds your Unified Balance.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/wallet/unified-balance/withdraw", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({
          amount: value,
          allocations: [{ ledgerAccountId: bucketId, amount: value }],
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Withdrawal failed");
        return;
      }
      setResult({ txHash: data.withdraw?.txHash ?? "", amount: value });
      setIdempotencyKey(crypto.randomUUID());
      setAmount("");
      router.refresh();
    } catch {
      setError("Withdrawal failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  const explorerUrl =
    result?.txHash && /^0x[0-9a-f]{64}$/i.test(result.txHash)
      ? `${SETTLEMENT_EXPLORER_URL}/tx/${result.txHash}`
      : null;

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="withdraw-title"
    >
      <button
        aria-label="Close withdrawal modal"
        onClick={handleClose}
        className="absolute inset-0 bg-[#0B1E3F]/50 backdrop-blur-[2px] animate-[fadeIn_.15s_ease]"
        tabIndex={-1}
      />

      <div className="relative w-full max-w-[420px] rounded-2xl bg-white shadow-[0_24px_80px_-20px_rgba(11,30,63,0.35)] animate-[popIn_.18s_ease]">
        <div className="flex items-start justify-between px-6 pt-6">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EEF3FF] text-[#2A5CE6]">
              <ArrowDownToLine size={18} />
            </span>
            <div>
              <h2 id="withdraw-title" className="text-base font-semibold text-[#0B1E3F]">
                Withdraw
              </h2>
              <p className="text-xs text-[#7C8CA6]">Unified Balance → bucket</p>
            </div>
          </div>
          <button
            onClick={handleClose}
            aria-label="Close"
            className="rounded-full p-2 text-[#7C8CA6] hover:bg-[#FAF9F6] hover:text-[#0B1E3F] transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        <div className="px-6 pb-6 pt-5">
          {result ? (
            <div className="space-y-4">
              <div className="flex flex-col items-center gap-3 py-4 text-center">
                <span className="flex h-12 w-12 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
                  <Check size={22} />
                </span>
                <div>
                  <p className="text-sm font-semibold text-[#0B1E3F]">
                    {result.amount} USDC withdrawn
                  </p>
                  <p className="mt-1 text-xs text-[#7C8CA6]">
                    Credited to {buckets.find((b) => b.id === bucketId)?.name ?? "your bucket"}.
                  </p>
                </div>
              </div>
              {explorerUrl && (
                <a
                  href={explorerUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="block text-center text-xs font-medium text-[#2A5CE6] hover:underline"
                >
                  View on explorer
                </a>
              )}
              <button type="button" onClick={handleClose} className="btn-3d w-full" style={primaryStyle}>
                Done
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <label htmlFor="withdraw-amount" className="text-xs font-semibold text-[#0B1E3F]">
                    Amount
                  </label>
                  <span className="text-[11px] text-[#7C8CA6]">
                    {available} USDC available
                  </span>
                </div>
                <div className="flex items-center gap-2 rounded-xl border border-[#E5E9F2] px-4 focus-within:border-[#2A5CE6] transition-colors">
                  <input
                    id="withdraw-amount"
                    type="text"
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    disabled={submitting}
                    placeholder="0.00"
                    autoFocus
                    className="min-w-0 flex-1 bg-transparent py-3 text-sm text-[#0B1E3F] outline-none placeholder:text-[#B7C2D6] disabled:opacity-50"
                  />
                  <span className="text-xs font-medium text-[#7C8CA6]">USDC</span>
                  <button
                    type="button"
                    onClick={() =>
                      setAmount(
                        maxWithdrawable > 0
                          ? (Math.floor(maxWithdrawable * 1_000_000) / 1_000_000)
                              .toFixed(6)
                              .replace(/\.?0+$/, "")
                          : ""
                      )
                    }
                    disabled={submitting || maxWithdrawable <= 0}
                    className="rounded-full bg-[#EEF3FF] px-2.5 py-1 text-[11px] font-semibold text-[#2A5CE6] hover:bg-[#E1E9FF] disabled:opacity-50"
                  >
                    Max
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="withdraw-bucket" className="mb-2 block text-xs font-semibold text-[#0B1E3F]">
                  To bucket
                </label>
                <select
                  id="withdraw-bucket"
                  value={bucketId}
                  onChange={(e) => setBucketId(e.target.value)}
                  disabled={submitting}
                  className="w-full rounded-xl border border-[#E5E9F2] bg-white px-4 py-3 text-sm text-[#0B1E3F] outline-none focus:border-[#2A5CE6] disabled:opacity-50"
                >
                  {buckets.length === 0 && <option value="">No buckets</option>}
                  {buckets.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} — {b.balance} USDC
                    </option>
                  ))}
                </select>
              </div>

              {error && (
                <div className="rounded-xl border border-red-100 bg-red-50 px-3.5 py-2.5 text-xs text-red-700" role="alert">
                  {error}
                </div>
              )}

              <p className="text-[11px] leading-relaxed text-[#7C8CA6]">
                The Gateway fee is taken from Unified Balance. Settles on Arc in about a minute.
              </p>

              <button
                type="submit"
                disabled={submitting || buckets.length === 0}
                className="btn-3d w-full"
                style={primaryStyle}
              >
                {submitting ? (
                  <span className="inline-flex items-center gap-2">
                    <Loader2 size={15} className="animate-spin" /> Withdrawing…
                  </span>
                ) : (
                  "Withdraw to bucket"
                )}
              </button>
            </form>
          )}
        </div>
      </div>

      <style>{`
        @keyframes fadeIn { from { opacity: 0 } to { opacity: 1 } }
        @keyframes popIn {
          from { opacity: 0; transform: translateY(6px) scale(.98) }
          to   { opacity: 1; transform: translateY(0)   scale(1) }
        }
      `}</style>
    </div>,
    document.body
  );
}

const primaryStyle = {
  "--btn-bg": "#2A5CE6",
  "--btn-bg-hover": "#2450d1",
  "--btn-edge": "#1A3FA8",
  "--btn-edge-hover": "#17358f",
  color: "#ffffff",
} as React.CSSProperties;
