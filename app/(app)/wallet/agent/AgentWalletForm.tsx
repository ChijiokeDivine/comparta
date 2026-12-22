// app/(app)/wallet/agent/AgentWalletForm.tsx
"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { playCue } from "@/lib/sound";
import Select, { type SelectOption } from "./Select";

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

const emptySubscribe = () => () => {};
const USDC_AMOUNT_RE = /^\d+(\.\d{1,6})?$/;

const inputClass =
  "w-full rounded-xl border border-[#E5E9F2] bg-white px-4 py-3 text-sm text-[#0B1E3F] placeholder:text-[#B7C2D6] focus:border-[#2A5CE6] focus:outline-none disabled:opacity-50";

const fieldLabelClass = "block text-xs text-[#7C8CA6]";
const labelClass = `${fieldLabelClass} mb-2`;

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

function newKey(): string {
  return crypto.randomUUID();
}

function windowOptions(current: string): SelectOption[] {
  const options: SelectOption[] = PERIOD_PRESETS.map((p) => ({
    value: p.period,
    label: p.label,
  }));
  if (!options.some((o) => o.value === current)) {
    options.push({ value: current, label: `${current}s` });
  }
  return options;
}

export default function AgentWalletForm({
  walletAddress,
  agentWallet,
}: {
  walletAddress: string | null;
  agentWallet: AgentWalletState;
}) {
  const router = useRouter();
  const mounted = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const [open, setOpen] = useState(false);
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

  const close = useCallback(() => {
    if (saving) return;
    setOpen(false);
    setStep(1);
    setPolicyError(null);
    setPolicyResult(null);
  }, [saving]);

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

  function updateWindow(index: number, patch: Partial<WindowRow>) {
    setWindows((prev) => prev.map((w, i) => (i === index ? { ...w, ...patch } : w)));
  }

  function validateLimits(): string | null {
    if (!USDC_AMOUNT_RE.test(perTxLimit.trim()) || Number(perTxLimit) <= 0) {
      return "Enter a positive per-transaction limit.";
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
      return "Each window needs a positive USDC limit.";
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
      return "Invalid recipient address.";
    }
    if (restrictRecipients && allowed.length === 0) {
      return "Add at least one recipient.";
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
    setStep(1);
    playCue("tick");
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="btn-3d btn-3d--sm"
        style={secondaryButtonStyle}
      >
        Set policy
      </button>

      {mounted && open
        ? createPortal(
            <div
              className="fixed inset-0 z-[9999] flex items-end justify-center sm:items-center sm:p-4"
              role="dialog"
              aria-modal="true"
              aria-labelledby="policy-title"
            >
              <button
                type="button"
                aria-label="Close"
                onClick={close}
                className="absolute inset-0 cursor-default bg-black/40 backdrop-blur-[2px] animate-[fadeIn_.15s_ease]"
                tabIndex={-1}
              />

              <div className="relative flex max-h-[90vh] w-full flex-col rounded-t-2xl bg-white shadow-[0_24px_80px_-20px_rgba(11,30,63,0.35)] animate-[popIn_.18s_ease] sm:max-w-lg sm:rounded-2xl">
                <div className="flex items-center justify-between px-6 pb-2 pt-5 sm:pt-6">
                  <h2 id="policy-title" className="text-base font-semibold text-[#0B1E3F]">
                    {policyResult ? "Policy saved" : step === 1 ? "Spending limits" : "Rules"}
                  </h2>
                  <button
                    type="button"
                    onClick={close}
                    disabled={saving}
                    aria-label="Close"
                    className="-mr-1 rounded-lg p-1 text-[#7C8CA6] transition-colors hover:text-[#0B1E3F] disabled:opacity-50"
                  >
                    <X size={18} aria-hidden="true" />
                  </button>
                </div>

                {policyResult ? (
                  <div className="space-y-5 px-6 pb-6 pt-3">
                    <div className="space-y-1.5">
                      {policyResult.txHashes.map((hash, i) => (
                        <a
                          key={hash}
                          href={policyResult.explorerUrls[i]}
                          target="_blank"
                          rel="noreferrer"
                          className="block break-all text-xs text-[#7C8CA6] underline"
                        >
                          {hash}
                        </a>
                      ))}
                    </div>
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
                  <form onSubmit={submitPolicy} className="flex min-h-0 flex-1 flex-col">
                    <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-4">
                      {step === 1 && (
                        <>
                          <div className="grid gap-4 sm:grid-cols-2">
                            <div className="min-w-0">
                              <label htmlFor="agent-per-tx" className={labelClass}>
                                Per transaction (USDC)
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
                            <div className="min-w-0">
                              <label htmlFor="agent-expiry" className={labelClass}>
                                Expires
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

                          <div className="space-y-3">
                            <div className="flex items-center justify-between">
                              <span className={fieldLabelClass}>Spending windows</span>
                              <button
                                type="button"
                                onClick={() =>
                                  setWindows((prev) => [
                                    ...prev,
                                    { period: "86400", limit: "100" },
                                  ])
                                }
                                disabled={saving || !isOwner || windows.length >= 4}
                                className="text-xs font-medium text-[#7C8CA6] transition-colors hover:text-[#0B1E3F] disabled:opacity-50"
                              >
                                + Add
                              </button>
                            </div>
                            {windows.map((w, index) => (
                              <div key={index} className="flex items-center gap-2">
                                <Select
                                  id={`agent-window-${index}`}
                                  ariaLabel={`Window ${index + 1} period`}
                                  value={w.period}
                                  onChange={(period) => updateWindow(index, { period })}
                                  options={windowOptions(w.period)}
                                  disabled={saving || !isOwner}
                                  className="min-w-0 flex-1"
                                />
                                <input
                                  aria-label={`Window ${index + 1} limit in USDC`}
                                  type="text"
                                  inputMode="decimal"
                                  value={w.limit}
                                  onChange={(e) =>
                                    updateWindow(index, { limit: e.target.value })
                                  }
                                  disabled={saving || !isOwner}
                                  placeholder="Limit"
                                  className={`${inputClass} min-w-0 flex-1`}
                                />
                                {windows.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setWindows((prev) => prev.filter((_, i) => i !== index))
                                    }
                                    disabled={saving || !isOwner}
                                    className="shrink-0 rounded-lg p-2 text-[#7C8CA6] transition-colors hover:text-[#0B1E3F] disabled:opacity-50"
                                    aria-label={`Remove window ${index + 1}`}
                                  >
                                    <X size={16} aria-hidden="true" />
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>
                        </>
                      )}

                      {step === 2 && (
                        <>
                          <div className="space-y-3">
                            <label className="flex items-center gap-2.5 text-sm text-[#0B1E3F]">
                              <input
                                type="checkbox"
                                checked={restrictRecipients}
                                onChange={(e) => setRestrictRecipients(e.target.checked)}
                                disabled={saving || !isOwner}
                              />
                              Only allow listed recipients
                            </label>

                            {restrictRecipients && (
                              <div>
                                <label htmlFor="agent-recipients" className={labelClass}>
                                  Recipients
                                </label>
                                <textarea
                                  id="agent-recipients"
                                  value={recipients}
                                  onChange={(e) => setRecipients(e.target.value)}
                                  disabled={saving || !isOwner}
                                  rows={3}
                                  placeholder="One address per line"
                                  className={`${inputClass} font-mono`}
                                />
                              </div>
                            )}
                          </div>

                          <div>
                            <label htmlFor="agent-instructions" className={labelClass}>
                              Instructions
                            </label>
                            <textarea
                              id="agent-instructions"
                              value={instructions}
                              onChange={(e) => setInstructions(e.target.value)}
                              disabled={saving || !isOwner}
                              rows={3}
                              placeholder="What the agent may spend on"
                              className={inputClass}
                            />
                          </div>

                          <label className="flex items-center gap-2.5 text-sm text-[#0B1E3F]">
                            <input
                              type="checkbox"
                              checked={active}
                              onChange={(e) => setActive(e.target.checked)}
                              disabled={saving || !isOwner}
                            />
                            Start active
                          </label>
                        </>
                      )}

                      {!isOwner && (
                        <p className="text-xs leading-relaxed text-[#7C8CA6]">
                          Only the wallet owner can change this policy. Owner:{" "}
                          <span className="font-mono break-all">{agentWallet.owner}</span>
                        </p>
                      )}

                      {policyError && (
                        <p className="text-sm text-red-600" role="alert">
                          {policyError}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center justify-end gap-2 border-t border-[#F2F4F8] px-6 py-4">
                      {step === 1 ? (
                        <button
                          type="button"
                          onClick={close}
                          disabled={saving}
                          className="rounded-xl px-4 py-2.5 text-sm font-medium text-[#7C8CA6] transition-colors hover:text-[#0B1E3F] disabled:opacity-50"
                        >
                          Cancel
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={goBack}
                          disabled={saving}
                          className="mr-auto rounded-xl px-4 py-2.5 text-sm font-medium text-[#7C8CA6] transition-colors hover:text-[#0B1E3F] disabled:opacity-50"
                        >
                          Back
                        </button>
                      )}
                      <button
                        type="submit"
                        disabled={saving || !isOwner}
                        className="btn-3d"
                        style={{ ...primaryButtonStyle, minWidth: "8rem" }}
                      >
                        {step === 1 ? "Continue" : saving ? "Saving…" : "Save policy"}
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
