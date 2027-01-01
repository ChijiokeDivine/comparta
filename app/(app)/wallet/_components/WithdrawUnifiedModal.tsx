"use client";

// app/(app)/wallet/_components/WithdrawUnifiedModal.tsx
//
// Withdraw from Circle Gateway's Unified Balance back onto Arc and into a
// bucket. The Gateway fee comes out of Unified Balance, so the bucket is
// credited exactly the amount entered.
//
// Centered modal on desktop, bottom drawer on mobile. Inputs are never
// auto-focused so opening the drawer on a phone doesn't summon the keyboard.

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { X, Check, ArrowDownToLine, ChevronDown, Loader2 } from "lucide-react";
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

function BucketSelect({
  id,
  value,
  onChange,
  buckets,
  disabled,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  buckets: Bucket[];
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [position, setPosition] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
  } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const selectedIndex = buckets.findIndex((b) => b.id === value);
  const selected = selectedIndex >= 0 ? buckets[selectedIndex] : null;
  const listId = `${id}-listbox`;

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: PointerEvent) {
      const target = e.target as Node;
      if (
        !rootRef.current?.contains(target) &&
        !listRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  // The list renders in a portal so the modal/drawer's scroll container can't
  // clip it. Anchor it to the trigger and flip above when there's no room below.
  useLayoutEffect(() => {
    if (!open) return;
    const button = buttonRef.current;
    if (!button) return;

    function updatePosition() {
      const rect = button!.getBoundingClientRect();
      const pad = 8;
      const width = Math.min(rect.width, window.innerWidth - pad * 2);
      const left = Math.min(
        Math.max(pad, rect.left),
        window.innerWidth - width - pad
      );
      const desiredHeight = Math.min(Math.max(buckets.length, 1) * 54 + 10, 224);
      const spaceBelow = window.innerHeight - rect.bottom - pad;
      const spaceAbove = rect.top - pad;
      const openUp = spaceBelow < desiredHeight && spaceAbove > spaceBelow;
      const maxHeight = Math.max(
        96,
        Math.min(224, openUp ? spaceAbove - 4 : spaceBelow - 4)
      );
      const height = Math.min(desiredHeight, maxHeight);
      const top = Math.max(
        pad,
        Math.min(
          openUp ? rect.top - height - 4 : rect.bottom + 4,
          window.innerHeight - height - pad
        )
      );
      setPosition({ top, left, width, maxHeight });
    }

    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, buckets.length]);

  // Close the list without letting Escape also dismiss the whole drawer.
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);

  function toggle() {
    if (disabled) return;
    if (!open) {
      setActive(selectedIndex);
    }
    setOpen((v) => !v);
  }

  function choose(nextId: string) {
    onChange(nextId);
    setOpen(false);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLButtonElement>) {
    if (disabled) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) {
        toggle();
        return;
      }
      const dir = e.key === "ArrowDown" ? 1 : -1;
      setActive((current) => {
        const next = current + dir;
        if (next < 0) return buckets.length - 1;
        if (next >= buckets.length) return 0;
        return next;
      });
      return;
    }
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (open) {
        if (active >= 0 && buckets[active]) choose(buckets[active].id);
      } else {
        toggle();
      }
      return;
    }
    if (e.key === "Escape" && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      return;
    }
    if (e.key === "Tab") {
      setOpen(false);
    }
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={
          open && active >= 0 ? `${listId}-${active}` : undefined
        }
        aria-label="Destination bucket"
        disabled={disabled}
        onClick={toggle}
        onKeyDown={onKeyDown}
        className="flex w-full items-center justify-between gap-3 rounded-xl border border-[#E5E9F2] bg-white px-4 py-3 text-left text-sm text-[#0B1E3F] transition-colors focus:border-[#2A5CE6] focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
      >
        <span className="flex min-w-0 items-center gap-2">
          <span
            className={`truncate ${selected ? "font-medium" : "text-[#7C8CA6]"}`}
          >
            {selected ? selected.name : buckets.length === 0 ? "No buckets" : "Select bucket"}
          </span>
          {selected && (
            <span className="shrink-0 text-xs tabular-nums text-[#7C8CA6]">
              {selected.balance} USDC
            </span>
          )}
        </span>
        <ChevronDown
          size={16}
          aria-hidden="true"
          className={`shrink-0 text-[#7C8CA6] transition-transform duration-150 ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {open &&
        position &&
        createPortal(
          <ul
            ref={listRef}
            id={listId}
            role="listbox"
            aria-label="Destination bucket"
            style={{
              position: "fixed",
              top: position.top,
              left: position.left,
              width: position.width,
              maxHeight: position.maxHeight,
            }}
            className="z-[10000] overflow-y-auto rounded-xl border border-[#E5E9F2] bg-white p-1 shadow-[0_16px_40px_-12px_rgba(11,30,63,0.18)]"
          >
            {buckets.length === 0 ? (
              <li className="px-3 py-2.5 text-sm text-[#7C8CA6]">No buckets</li>
            ) : (
              buckets.map((bucket, index) => {
                const isSelected = bucket.id === value;
                const isActive = index === active;
                return (
                  <li
                    key={bucket.id}
                    id={`${listId}-${index}`}
                    role="option"
                    aria-selected={isSelected}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setActive(index)}
                    onClick={() => choose(bucket.id)}
                    className={`flex cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-sm transition-colors ${
                      isActive ? "bg-[#F7F8FB]" : ""
                    } ${
                      isSelected
                        ? "font-medium text-[#0B1E3F]"
                        : "text-[#3E4A6B]"
                    }`}
                  >
                    <span className="min-w-0">
                      <span className="block truncate">{bucket.name}</span>
                      <span className="mt-0.5 block text-xs tabular-nums text-[#7C8CA6]">
                        {bucket.balance} USDC
                      </span>
                    </span>
                    {isSelected && (
                      <Check
                        size={15}
                        aria-hidden="true"
                        className="shrink-0 text-[#0B1E3F]"
                      />
                    )}
                  </li>
                );
              })
            )}
          </ul>,
          document.body
        )}
    </div>
  );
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
      className="fixed inset-0 z-[9999] flex items-end justify-center sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="withdraw-title"
    >
      <button
        type="button"
        aria-label="Close withdrawal modal"
        onClick={handleClose}
        className="absolute inset-0 cursor-default bg-[#0B1E3F]/50 backdrop-blur-[2px] animate-[fadeIn_.15s_ease]"
        tabIndex={-1}
      />

      <div className="relative max-h-[92dvh] w-full max-w-[420px] overflow-y-auto overscroll-contain rounded-t-2xl bg-white shadow-[0_24px_80px_-20px_rgba(11,30,63,0.35)] animate-[sheetUp_.22s_cubic-bezier(0.22,1,0.36,1)] sm:max-h-[92vh] sm:rounded-2xl sm:animate-[popIn_.18s_ease]">
        <div
          aria-hidden="true"
          className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-[#E5E9F2] sm:hidden"
        />

        <div className="flex items-start justify-between gap-3 px-5 pt-4 sm:px-6 sm:pt-6">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EEF3FF] text-[#2A5CE6]">
              <ArrowDownToLine size={18} />
            </span>
            <div>
              <h2 id="withdraw-title" className="text-base font-semibold text-[#0B1E3F]">
                Withdraw
              </h2>
              <p className="text-xs text-[#7C8CA6]">Unified Balance</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close"
            className="-mr-1 rounded-full p-2 text-[#7C8CA6] transition-colors hover:bg-[#FAF9F6] hover:text-[#0B1E3F]"
          >
            <X size={18} />
          </button>
        </div>

        <div className="px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-5 sm:px-6 sm:pb-6">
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
                <div className="mb-2 flex items-baseline justify-between gap-3">
                  <label htmlFor="withdraw-amount" className="text-xs font-semibold text-[#0B1E3F]">
                    Amount
                  </label>
                  <span className="text-[11px] tabular-nums text-[#7C8CA6]">
                    {available} USDC available
                  </span>
                </div>
                <div className="flex items-center gap-2 rounded-xl border border-[#E5E9F2] px-4 focus-within:border-[#2A5CE6] transition-colors">
                  <input
                    id="withdraw-amount"
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    disabled={submitting}
                    placeholder="0.00"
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
                  To
                </label>
                <BucketSelect
                  id="withdraw-bucket"
                  value={bucketId}
                  onChange={setBucketId}
                  buckets={buckets}
                  disabled={submitting}
                />
              </div>

              {error && (
                <div className="rounded-xl border border-red-100 bg-red-50 px-3.5 py-2.5 text-xs text-red-700" role="alert">
                  {error}
                </div>
              )}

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
                  "Withdraw"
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
        @keyframes sheetUp {
          from { opacity: 0; transform: translateY(100%) }
          to   { opacity: 1; transform: translateY(0) }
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
