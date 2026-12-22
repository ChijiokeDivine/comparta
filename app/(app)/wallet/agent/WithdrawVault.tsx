// app/(app)/wallet/agent/WithdrawVault.tsx
"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { playCue } from "@/lib/sound";
import Select from "./Select";

const emptySubscribe = () => () => {};
const USDC_AMOUNT_RE = /^\d+(\.\d{1,6})?$/;

const primaryButtonStyle = {
  "--btn-bg": "#2A5CE6",
  "--btn-bg-hover": "#2450d1",
  "--btn-edge": "#1A3FA8",
  "--btn-edge-hover": "#17358f",
  color: "#ffffff",
} as React.CSSProperties;

const secondaryButtonStyle = {
  "--btn-bg": "#ffffff",
  "--btn-bg-hover": "#F7F8FB",
  "--btn-edge": "#D0D5E0",
  "--btn-edge-hover": "#B8BFC9",
  color: "#0B1E3F",
  border: "1px solid #E5E9F2",
} as React.CSSProperties;

interface Bucket {
  id: string;
  name: string;
  balance: string;
}

export default function WithdrawVault({
  buckets,
  available,
  walletAddress,
}: {
  buckets: Bucket[];
  /** Vault tracked balance (decimal USDC string) — the withdrawable amount. */
  available: string;
  /** Organization Circle wallet that receives the funds (the vault owner). */
  walletAddress: string;
}) {
  const router = useRouter();
  const mounted = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const [open, setOpen] = useState(false);
  const [bucketId, setBucketId] = useState(buckets[0]?.id ?? "");
  const [amount, setAmount] = useState("");
  const [withdrawing, setWithdrawing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    amount: string;
    txHash: string;
    explorerUrl: string;
  } | null>(null);

  const hasFunds = USDC_AMOUNT_RE.test(available) && Number(available) > 0;
  const disabled = !hasFunds || buckets.length === 0;

  const close = useCallback(() => {
    if (withdrawing) return;
    setOpen(false);
    setAmount("");
    setError(null);
    setResult(null);
  }, [withdrawing]);

  useEffect(() => {
    if (!open) return;

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";

    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, close]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const trimmed = amount.trim();
    if (!USDC_AMOUNT_RE.test(trimmed) || Number(trimmed) <= 0) {
      setError("Enter a valid USDC amount.");
      playCue("error");
      return;
    }
    if (Number(trimmed) > Number(available)) {
      setError(`You can withdraw at most ${available} USDC.`);
      playCue("error");
      return;
    }
    if (!bucketId) {
      setError("Choose a bucket.");
      playCue("error");
      return;
    }

    setWithdrawing(true);
    playCue("tick");
    try {
      const res = await fetch("/api/agent-wallet/withdraw", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({ ledgerAccountId: bucketId, amount: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Withdrawal failed.");
        playCue("error");
        return;
      }
      setResult(data);
      setAmount("");
      playCue("success");
      router.refresh();
    } catch {
      setError("Withdrawal failed. Please try again.");
      playCue("error");
    } finally {
      setWithdrawing(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={disabled}
        title={
          buckets.length === 0
            ? "No buckets available"
            : !hasFunds
              ? "Nothing to withdraw"
              : undefined
        }
        className="btn-3d btn-3d--sm"
        style={secondaryButtonStyle}
      >
        Withdraw
      </button>

      {mounted && open
        ? createPortal(
            <div
              className="fixed inset-0 z-[9999] flex items-end justify-center sm:items-center sm:p-4"
              role="dialog"
              aria-modal="true"
              aria-labelledby="withdraw-vault-title"
            >
              <button
                type="button"
                aria-label="Close"
                onClick={close}
                className="absolute inset-0 cursor-default bg-black/40 backdrop-blur-[2px] animate-[fadeIn_.15s_ease]"
                tabIndex={-1}
              />

              <div className="relative w-full rounded-t-2xl bg-white shadow-[0_24px_80px_-20px_rgba(11,30,63,0.35)] animate-[popIn_.18s_ease] sm:max-w-md sm:rounded-2xl">
                <div className="flex items-center justify-between px-6 pb-2 pt-5 sm:pt-6">
                  <h2 id="withdraw-vault-title" className="text-base font-semibold text-[#0B1E3F]">
                    Withdraw from vault
                  </h2>
                  <button
                    type="button"
                    onClick={close}
                    disabled={withdrawing}
                    aria-label="Close"
                    className="-mr-1 rounded-lg p-1 text-[#7C8CA6] transition-colors hover:text-[#0B1E3F] disabled:opacity-50"
                  >
                    <X size={18} aria-hidden="true" />
                  </button>
                </div>

                {result ? (
                  <div className="space-y-5 px-6 pb-6 pt-3">
                    <p className="text-sm text-[#0B1E3F]">Withdrew {result.amount} USDC.</p>
                    <a
                      href={result.explorerUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="block break-all text-xs text-[#7C8CA6] underline"
                    >
                      View transaction
                    </a>
                    <button
                      type="button"
                      onClick={close}
                      className="btn-3d w-full"
                      style={primaryButtonStyle}
                    >
                      Done
                    </button>
                  </div>
                ) : (
                  <form onSubmit={submit}>
                    <div className="space-y-6 px-6 py-4">
                      <div>
                        <div className="mb-2 flex items-center justify-between gap-3">
                          <label
                            htmlFor="withdraw-vault-amount"
                            className="text-xs text-[#7C8CA6]"
                          >
                            Amount (USDC)
                          </label>
                          <button
                            type="button"
                            onClick={() => setAmount(available)}
                            disabled={withdrawing}
                            className="text-xs font-medium tabular-nums text-[#7C8CA6] transition-colors hover:text-[#0B1E3F] disabled:opacity-50"
                          >
                            Max · {available}
                          </button>
                        </div>
                        <input
                          id="withdraw-vault-amount"
                          type="text"
                          inputMode="decimal"
                          value={amount}
                          onChange={(e) => setAmount(e.target.value)}
                          disabled={withdrawing}
                          placeholder="0.00"
                          autoFocus
                          className="w-full rounded-xl border border-[#E5E9F2] bg-white px-4 py-3 text-2xl font-semibold tabular-nums text-[#0B1E3F] placeholder:text-[#B7C2D6] focus:border-[#2A5CE6] focus:outline-none disabled:opacity-50"
                        />
                      </div>

                      <div>
                        <span className="mb-2 block text-xs text-[#7C8CA6]">
                          Credit to bucket
                        </span>
                        <Select
                          id="withdraw-vault-bucket"
                          ariaLabel="Credit to bucket"
                          value={bucketId}
                          onChange={setBucketId}
                          disabled={withdrawing || buckets.length === 0}
                          placeholder="No buckets"
                          options={buckets.map((b) => ({
                            value: b.id,
                            label: b.name,
                            hint: `${b.balance} USDC`,
                          }))}
                        />
                      </div>

                      <div>
                        <span className="mb-2 block text-xs text-[#7C8CA6]">To</span>
                        <div className="rounded-xl border border-[#E5E9F2] bg-[#F7F8FB] px-4 py-3">
                          <p className="text-sm text-[#0B1E3F]">Organization wallet</p>
                          <p className="mt-1 break-all font-mono text-xs text-[#7C8CA6]">
                            {walletAddress}
                          </p>
                        </div>
                      </div>

                      {error && (
                        <p className="text-sm text-red-600" role="alert">
                          {error}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center justify-end gap-2 px-6 pb-6 pt-2">
                      <button
                        type="button"
                        onClick={close}
                        disabled={withdrawing}
                        className="rounded-xl px-4 py-2.5 text-sm font-medium text-[#7C8CA6] transition-colors hover:text-[#0B1E3F] disabled:opacity-50"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={withdrawing || disabled}
                        className="btn-3d"
                        style={{ ...primaryButtonStyle, minWidth: "8rem" }}
                      >
                        {withdrawing ? "Withdrawing…" : "Withdraw"}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>,
            document.body
          )
        : null}
    </>
  );
}
