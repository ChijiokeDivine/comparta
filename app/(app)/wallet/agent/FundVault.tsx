// app/(app)/wallet/agent/FundVault.tsx
"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { playCue } from "@/lib/sound";

const emptySubscribe = () => () => {};
const USDC_AMOUNT_RE = /^\d+(\.\d{1,6})?$/;

interface Bucket {
  id: string;
  name: string;
  balance: string;
}

export default function FundVault({ buckets }: { buckets: Bucket[] }) {
  const router = useRouter();
  const mounted = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const [open, setOpen] = useState(false);
  const [bucketId, setBucketId] = useState(buckets[0]?.id ?? "");
  const [amount, setAmount] = useState("");
  const [funding, setFunding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    amount: string;
    fundTxHash: string;
    explorerUrl: string;
  } | null>(null);

  function close() {
    setOpen(false);
    setAmount("");
    setError(null);
    setResult(null);
  }

  useEffect(() => {
    if (!open) return;

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !funding) close();
    };
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";

    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, funding]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!USDC_AMOUNT_RE.test(amount.trim()) || Number(amount) <= 0) {
      setError("Enter a valid USDC amount.");
      playCue("error");
      return;
    }
    if (!bucketId) {
      setError("Select a bucket.");
      playCue("error");
      return;
    }

    setFunding(true);
    playCue("tick");
    try {
      const res = await fetch("/api/agent-wallet/fund", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({ ledgerAccountId: bucketId, amount: amount.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Funding failed.");
        playCue("error");
        return;
      }
      setResult(data);
      setAmount("");
      playCue("success");
      router.refresh();
    } catch {
      setError("Funding failed. Please try again.");
      playCue("error");
    } finally {
      setFunding(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={buckets.length === 0}
        title={buckets.length === 0 ? "No buckets available" : undefined}
        className="btn-3d"
        style={{
          "--btn-bg": "#2A5CE6",
          "--btn-bg-hover": "#2450d1",
          "--btn-edge": "#1A3FA8",
          "--btn-edge-hover": "#17358f",
          color: "#ffffff",
          minWidth: "9rem",
        } as React.CSSProperties}
      >
        Fund vault
      </button>

      {mounted && open
        ? createPortal(
            <div
              className="fixed inset-0 z-[9999] flex items-end justify-center sm:items-center sm:p-4"
              role="dialog"
              aria-modal="true"
              aria-labelledby="fund-vault-title"
            >
              <button
                type="button"
                aria-label="Close"
                onClick={close}
                className="absolute inset-0 cursor-default bg-black/40 backdrop-blur-[2px] animate-[fadeIn_.15s_ease]"
                tabIndex={-1}
              />

              <div className="relative w-full rounded-t-2xl bg-white px-6 pb-6 pt-5 shadow-[0_24px_80px_-20px_rgba(11,30,63,0.35)] animate-[popIn_.18s_ease] sm:max-w-sm sm:rounded-2xl sm:pt-6">
                <h2 id="fund-vault-title" className="text-sm font-semibold text-[#0B1E3F]">
                  Fund vault
                </h2>

                {result ? (
                  <div className="mt-4 space-y-4">
                    <p className="text-sm text-[#0B1E3F]">
                      Funded {result.amount} USDC.
                    </p>
                    <a
                      href={result.explorerUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="block break-all text-xs text-[#7C8CA6] underline"
                    >
                      {result.fundTxHash}
                    </a>
                    <button
                      type="button"
                      onClick={close}
                      className="w-full rounded-xl border border-[#E5E9F2] px-4 py-2.5 text-sm font-medium text-[#3E4A6B] transition-colors hover:bg-[#F7F8FB]"
                    >
                      Done
                    </button>
                  </div>
                ) : (
                  <form onSubmit={submit} className="mt-4 space-y-4">
                    <div>
                      <label
                        htmlFor="fund-vault-amount"
                        className="mb-2 block text-xs text-[#7C8CA6]"
                      >
                        Amount (USDC)
                      </label>
                      <input
                        id="fund-vault-amount"
                        type="text"
                        inputMode="decimal"
                        value={amount}
                        onChange={(e) => setAmount(e.target.value)}
                        disabled={funding}
                        placeholder="0.00"
                        autoFocus
                        className="w-full rounded-xl border border-[#E5E9F2] px-4 py-3 text-2xl font-semibold tabular-nums text-[#0B1E3F] placeholder:text-[#B7C2D6] focus:border-[#2A5CE6] focus:outline-none disabled:opacity-50"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="fund-vault-bucket"
                        className="mb-2 block text-xs text-[#7C8CA6]"
                      >
                        From
                      </label>
                      <select
                        id="fund-vault-bucket"
                        value={bucketId}
                        onChange={(e) => setBucketId(e.target.value)}
                        disabled={funding || buckets.length === 0}
                        className="w-full rounded-xl border border-[#E5E9F2] bg-white px-4 py-2.5 text-sm text-[#0B1E3F] focus:border-[#2A5CE6] focus:outline-none disabled:opacity-50"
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
                      <p className="text-sm text-red-600" role="alert">
                        {error}
                      </p>
                    )}

                    <div className="flex gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={close}
                        disabled={funding}
                        className="flex-1 rounded-xl border border-[#E5E9F2] px-4 py-2.5 text-sm font-medium text-[#3E4A6B] transition-colors hover:bg-[#F7F8FB] disabled:opacity-50"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={funding || buckets.length === 0}
                        className="flex-1 rounded-xl bg-[#2A5CE6] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#2450d1] disabled:opacity-50"
                      >
                        {funding ? "Funding…" : "Fund"}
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
