// app/(app)/wallet/agent/AgentWalletForm.tsx
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { playCue } from "@/lib/sound";

interface AgentWalletState {
  address: string;
  token: string;
  owner: string;
  paused: boolean;
  balance: string;
  totalFunded: string;
  totalSpent: string;
}

interface WindowRow {
  period: string;
  limit: string;
}

const PERIOD_PRESETS = [
  { label: "Hourly", period: "3600" },
  { label: "Daily", period: "86400" },
  { label: "Weekly", period: "604800" },
];

const inputClass =
  "w-full rounded-xl border border-[#E5E9F2] px-4 py-3 text-sm text-[#0B1E3F] focus:border-[#2A5CE6] disabled:opacity-50";

const primaryButtonStyle = {
  "--btn-bg": "#2A5CE6",
  "--btn-bg-hover": "#2450d1",
  "--btn-edge": "#1A3FA8",
  "--btn-edge-hover": "#17358f",
  color: "#ffffff",
} as React.CSSProperties;

const USDC_AMOUNT_RE = /^\d+(\.\d{1,6})?$/;

function newKey(): string {
  return crypto.randomUUID();
}

export default function AgentWalletForm({
  walletAddress,
  agentWallet,
}: {
  walletAddress: string | null;
  agentWallet: AgentWalletState;
}) {
  const router = useRouter();
  const [step, setStep] = useState<1 | 2>(1);

  // ── Policy ───────────────────────────────────────────────────────────
  const [perTxLimit, setPerTxLimit] = useState("50");
  const [windows, setWindows] = useState<WindowRow[]>([{ period: "86400", limit: "100" }]);
  const [expiresAt, setExpiresAt] = useState("");
  const [restrictRecipients, setRestrictRecipients] = useState(false);
  const [recipients, setRecipients] = useState("");
  const [instructions, setInstructions] = useState("");
  const [active, setActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [policyError, setPolicyError] = useState<string | null>(null);
  const [policyResult, setPolicyResult] = useState<{
    txHashes: string[];
    explorerUrls: string[];
  } | null>(null);

  const isOwner =
    Boolean(walletAddress) && walletAddress!.toLowerCase() === agentWallet.owner.toLowerCase();

  function updateWindow(index: number, patch: Partial<WindowRow>) {
    setWindows((prev) => prev.map((w, i) => (i === index ? { ...w, ...patch } : w)));
  }

  function validateLimits(): string | null {
    if (!USDC_AMOUNT_RE.test(perTxLimit.trim()) || Number(perTxLimit) <= 0) {
      return "Per-transaction limit must be a positive USDC amount.";
    }
    if (windows.length === 0) {
      return "Add at least one spending window.";
    }
    if (
      windows.some(
        (w) =>
          !Number.isInteger(Number(w.period)) ||
          Number(w.period) < 60 ||
          !USDC_AMOUNT_RE.test(w.limit.trim()) ||
          Number(w.limit) <= 0
      )
    ) {
      return "Each window needs a period of at least 60 seconds and a positive USDC limit.";
    }
    if (expiresAt && !Number.isFinite(new Date(expiresAt).getTime())) {
      return "Invalid expiry date.";
    }
    if (expiresAt && new Date(expiresAt).getTime() <= Date.now()) {
      return "Expiry must be in the future.";
    }
    return null;
  }

  function validateRecipients(): string | null {
    const allowed = recipients
      .split(/[\s,]+/)
      .map((r) => r.trim())
      .filter(Boolean);
    if (allowed.some((r) => !/^0x[0-9a-fA-F]{40}$/.test(r))) {
      return "Recipient allowlist contains an invalid address.";
    }
    if (restrictRecipients && allowed.length === 0) {
      return "Add at least one allowed recipient, or turn the allowlist off.";
    }
    return null;
  }

  async function submitPolicy(e: React.FormEvent) {
    e.preventDefault();
    setPolicyError(null);

    const limitError = validateLimits();
    if (limitError) {
      setPolicyError(limitError);
      playCue("error");
      return;
    }

    if (step < 2) {
      setStep(2);
      playCue("tick");
      return;
    }

    setPolicyResult(null);

    const recipientError = validateRecipients();
    if (recipientError) {
      setPolicyError(recipientError);
      playCue("error");
      return;
    }

    const parsedWindows = windows.map((w) => ({
      period: Number(w.period),
      limit: w.limit.trim(),
    }));

    let expiresAtUnix: number | null = null;
    if (expiresAt) {
      const ms = new Date(expiresAt).getTime();
      expiresAtUnix = Math.floor(ms / 1000);
    }

    const allowedRecipients = recipients
      .split(/[\s,]+/)
      .map((r) => r.trim())
      .filter(Boolean);

    setSaving(true);
    playCue("tick");
    try {
      const res = await fetch("/api/agent-wallet/policy", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": newKey() },
        body: JSON.stringify({
          perTxLimit: perTxLimit.trim(),
          windows: parsedWindows,
          expiresAt: expiresAtUnix,
          restrictRecipients,
          instructions: instructions.trim() ? instructions : undefined,
          allowedRecipients: allowedRecipients.length ? allowedRecipients : undefined,
          active,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPolicyError(data.error ?? "Could not save the policy.");
        playCue("error");
        return;
      }
      setPolicyResult(data);
      playCue("success");
      router.refresh();
    } catch {
      setPolicyError("Could not save the policy. Please try again.");
      playCue("error");
    } finally {
      setSaving(false);
    }
  }

  function goBack() {
    setPolicyError(null);
    setStep((s) => (s > 1 ? 1 : s));
    playCue("tick");
  }

  return (
    <div className="space-y-5">
      <form onSubmit={submitPolicy} className="space-y-5">
        {step === 1 && (
            <>
              <div>
                <h2 className="text-sm font-semibold text-[#0B1E3F]">Spending limits</h2>
                <p className="mt-1 text-xs text-[#7C8CA6]">
                  These limits are enforced on-chain and apply to every spend from the vault.
                </p>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="agent-per-tx" className="mb-2 block text-sm font-semibold text-[#0B1E3F]">
                    Per-transaction limit (USDC)
                  </label>
                  <input
                    id="agent-per-tx"
                    type="text"
                    inputMode="decimal"
                    value={perTxLimit}
                    onChange={(e) => setPerTxLimit(e.target.value)}
                    disabled={saving || !isOwner}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label htmlFor="agent-expiry" className="mb-2 block text-sm font-semibold text-[#0B1E3F]">
                    Expires (optional)
                  </label>
                  <input
                    id="agent-expiry"
                    type="datetime-local"
                    value={expiresAt}
                    onChange={(e) => setExpiresAt(e.target.value)}
                    disabled={saving || !isOwner}
                    className={inputClass}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-[#0B1E3F]">Spending windows</span>
                  <button
                    type="button"
                    onClick={() => setWindows((prev) => [...prev, { period: "86400", limit: "100" }])}
                    disabled={saving || !isOwner || windows.length >= 4}
                    className="text-xs font-semibold text-[#2A5CE6] hover:underline disabled:opacity-50"
                  >
                    + Add window
                  </button>
                </div>
                {windows.map((w, index) => (
                  <div key={index} className="flex gap-2">
                    <select
                      aria-label={`Window ${index + 1} period`}
                      value={w.period}
                      onChange={(e) => updateWindow(index, { period: e.target.value })}
                      disabled={saving || !isOwner}
                      className={inputClass}
                    >
                      {PERIOD_PRESETS.map((p) => (
                        <option key={p.period} value={p.period}>
                          {p.label}
                        </option>
                      ))}
                      {!PERIOD_PRESETS.some((p) => p.period === w.period) && (
                        <option value={w.period}>{w.period} seconds</option>
                      )}
                    </select>
                    <input
                      aria-label={`Window ${index + 1} limit in USDC`}
                      type="text"
                      inputMode="decimal"
                      value={w.limit}
                      onChange={(e) => updateWindow(index, { limit: e.target.value })}
                      disabled={saving || !isOwner}
                      placeholder="Limit (USDC)"
                      className={inputClass}
                    />
                    {windows.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setWindows((prev) => prev.filter((_, i) => i !== index))}
                        disabled={saving || !isOwner}
                        className="shrink-0 px-2 text-sm text-[#7C8CA6] hover:text-red-600 disabled:opacity-50"
                        aria-label={`Remove window ${index + 1}`}
                      >
                        ✕
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}

        {step === 2 && (
            <>
              <div>
                <h2 className="text-sm font-semibold text-[#0B1E3F]">Safety rules</h2>
                <p className="mt-1 text-xs text-[#7C8CA6]">
                  Decide where the agent may send funds and what it is allowed to spend on.
                </p>
              </div>

              <label className="flex items-center gap-2 text-sm text-[#0B1E3F]">
                <input
                  type="checkbox"
                  checked={restrictRecipients}
                  onChange={(e) => setRestrictRecipients(e.target.checked)}
                  disabled={saving || !isOwner}
                />
                Only allow payments to the recipients below
              </label>

              {restrictRecipients && (
                <div>
                  <label htmlFor="agent-recipients" className="mb-2 block text-sm font-semibold text-[#0B1E3F]">
                    Allowed recipients
                  </label>
                  <textarea
                    id="agent-recipients"
                    value={recipients}
                    onChange={(e) => setRecipients(e.target.value)}
                    disabled={saving || !isOwner}
                    rows={3}
                    placeholder="0x…, one per line or comma-separated"
                    className={`${inputClass} font-mono`}
                  />
                </div>
              )}

              <div>
                <label htmlFor="agent-instructions" className="mb-2 block text-sm font-semibold text-[#0B1E3F]">
                  Instructions (optional)
                </label>
                <textarea
                  id="agent-instructions"
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  disabled={saving || !isOwner}
                  rows={3}
                  placeholder="What this agent is allowed to spend on."
                  className={inputClass}
                />
              </div>

              <label className="flex items-center gap-2 text-sm text-[#0B1E3F]">
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                  disabled={saving || !isOwner}
                />
                Start active after saving
              </label>
            </>
          )}

          {!isOwner && (
            <p className="rounded-xl border border-amber-100 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              Only the contract owner can change a policy. The owner is{" "}
              <span className="font-mono">{agentWallet.owner}</span>
              {walletAddress ? ` - this organization's wallet is ${walletAddress}.` : "."}
            </p>
          )}

          {policyError && (
            <p className="rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
              {policyError}
            </p>
          )}
          {policyResult && (
            <div className="space-y-1 rounded-xl border border-green-100 bg-green-50 px-4 py-3 text-sm text-green-800">
              <p className="font-semibold">Policy saved.</p>
              {policyResult.txHashes.map((hash, i) => (
                <a
                  key={hash}
                  href={policyResult.explorerUrls[i]}
                  target="_blank"
                  rel="noreferrer"
                  className="block break-all text-xs underline"
                >
                  {hash}
                </a>
              ))}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-1">
            {step > 1 && (
              <button
                type="button"
                onClick={goBack}
                disabled={saving}
                className="mr-auto text-sm font-semibold text-[#7C8CA6] hover:text-[#0B1E3F] disabled:opacity-50"
              >
                Back
              </button>
            )}
            <button
              type="submit"
              disabled={saving || !isOwner}
              className="btn-3d"
              style={{ ...primaryButtonStyle, minWidth: "10rem" }}
            >
              {step === 1 ? "Continue" : saving ? "Saving…" : "Save policy"}
            </button>
          </div>
        </form>
    </div>
  );
}
