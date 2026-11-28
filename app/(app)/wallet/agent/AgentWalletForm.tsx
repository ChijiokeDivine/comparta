// app/(app)/wallet/agent/AgentWalletForm.tsx
"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import InfoTooltip from "@/app/components/InfoTooltip";

interface Bucket {
  id: string;
  name: string;
  balance: string;
}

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

function newKey(): string {
  return crypto.randomUUID();
}

export default function AgentWalletForm({
  walletAddress,
  agentWallet,
  buckets,
}: {
  walletAddress: string | null;
  agentWallet: AgentWalletState;
  buckets: Bucket[];
}) {
  const router = useRouter();

  // ── Funding ──────────────────────────────────────────────────────────
  const [bucketId, setBucketId] = useState(buckets[0]?.id ?? "");
  const [amount, setAmount] = useState("");
  const [funding, setFunding] = useState(false);
  const [fundError, setFundError] = useState<string | null>(null);
  const [fundResult, setFundResult] = useState<{
    amount: string;
    fundTxHash: string;
    explorerUrl: string;
  } | null>(null);

  async function submitFunding(e: React.FormEvent) {
    e.preventDefault();
    setFundError(null);
    setFundResult(null);

    if (!/^\d+(\.\d{1,6})?$/.test(amount.trim()) || Number(amount) <= 0) {
      setFundError("Enter a valid USDC amount (up to 6 decimal places).");
      return;
    }
    if (!bucketId) {
      setFundError("Select a bucket to fund from.");
      return;
    }

    setFunding(true);
    try {
      const res = await fetch("/api/agent-wallet/fund", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": newKey() },
        body: JSON.stringify({ ledgerAccountId: bucketId, amount: amount.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFundError(data.error ?? "Funding failed.");
        return;
      }
      setFundResult(data);
      setAmount("");
      router.refresh();
    } catch {
      setFundError("Funding failed. Please try again.");
    } finally {
      setFunding(false);
    }
  }

  // ── Policy ───────────────────────────────────────────────────────────
  const [agent, setAgent] = useState("");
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

  // Remember the last agent address entered in this browser so a refresh
  // doesn't force the user to look it up again.
  const agentStorageKey = `agent-wallet:${agentWallet.address}:last-agent`;
  useEffect(() => {
    // Defer to a callback so we don't set state synchronously during render.
    const id = window.setTimeout(() => {
      try {
        const saved = window.localStorage.getItem(agentStorageKey);
        if (saved && /^0x[0-9a-fA-F]{40}$/.test(saved)) setAgent(saved);
      } catch {
        // localStorage unavailable — the field simply stays empty.
      }
    }, 0);
    return () => window.clearTimeout(id);
  }, [agentStorageKey]);

  const trimmedAgent = agent.trim();
  const agentValid = /^0x[0-9a-fA-F]{40}$/.test(trimmedAgent);
  const agentIsVault =
    agentValid && trimmedAgent.toLowerCase() === agentWallet.address.toLowerCase();
  const agentInvalid = agent.length > 0 && (!agentValid || agentIsVault);
  const agentInputClass = agentInvalid
    ? "w-full rounded-xl border border-red-300 px-4 py-3 font-mono text-sm text-[#0B1E3F] focus:border-red-400 disabled:opacity-50"
    : `${inputClass} font-mono`;

  function updateWindow(index: number, patch: Partial<WindowRow>) {
    setWindows((prev) => prev.map((w, i) => (i === index ? { ...w, ...patch } : w)));
  }

  async function submitPolicy(e: React.FormEvent) {
    e.preventDefault();
    setPolicyError(null);
    setPolicyResult(null);

    if (!/^0x[0-9a-fA-F]{40}$/.test(agent.trim())) {
      setPolicyError("Enter a valid agent address.");
      return;
    }
    if (agent.trim().toLowerCase() === agentWallet.address.toLowerCase()) {
      setPolicyError("That is the vault address. Enter the agent's own wallet address.");
      return;
    }
    if (!/^\d+(\.\d{1,6})?$/.test(perTxLimit.trim()) || Number(perTxLimit) <= 0) {
      setPolicyError("Per-transaction limit must be a positive USDC amount.");
      return;
    }

    const parsedWindows = windows.map((w) => ({
      period: Number(w.period),
      limit: w.limit.trim(),
    }));
    if (
      parsedWindows.length === 0 ||
      parsedWindows.some(
        (w) => !Number.isInteger(w.period) || w.period < 60 || !/^\d+(\.\d{1,6})?$/.test(w.limit)
      )
    ) {
      setPolicyError("Each window needs a period of at least 60 seconds and a valid USDC limit.");
      return;
    }

    const allowedRecipients = recipients
      .split(/[\s,]+/)
      .map((r) => r.trim())
      .filter(Boolean);
    if (allowedRecipients.some((r) => !/^0x[0-9a-fA-F]{40}$/.test(r))) {
      setPolicyError("Recipient allowlist contains an invalid address.");
      return;
    }

    let expiresAtUnix: number | null = null;
    if (expiresAt) {
      const ms = new Date(expiresAt).getTime();
      if (!Number.isFinite(ms)) {
        setPolicyError("Invalid expiry date.");
        return;
      }
      expiresAtUnix = Math.floor(ms / 1000);
    }

    setSaving(true);
    try {
      const res = await fetch("/api/agent-wallet/policy", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": newKey() },
        body: JSON.stringify({
          agent: agent.trim(),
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
        return;
      }
      setPolicyResult(data);
      try {
        window.localStorage.setItem(agentStorageKey, agent.trim());
      } catch {
        // Not critical — only a convenience for the next visit.
      }
      router.refresh();
    } catch {
      setPolicyError("Could not save the policy. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Funding */}
      <form
        onSubmit={submitFunding}
        className="space-y-4 rounded-2xl border border-[#E5E9F2] bg-white p-5"
      >
        <div>
          <h2 className="text-sm font-semibold text-[#0B1E3F]">Fund from a bucket</h2>
          <p className="mt-1 text-xs text-[#7C8CA6]">
            Approves and deposits USDC into {agentWallet.address.slice(0, 6)}…
            {agentWallet.address.slice(-4)}. The bucket is debited after the deposit confirms.
          </p>
        </div>

        {fundError && (
          <p className="rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
            {fundError}
          </p>
        )}
        {fundResult && (
          <div className="space-y-1 rounded-xl border border-green-100 bg-green-50 px-4 py-3 text-sm text-green-800">
            <p className="font-semibold">Funded {fundResult.amount} USDC — bucket debited.</p>
            <a href={fundResult.explorerUrl} target="_blank" rel="noreferrer" className="break-all text-xs underline">
              {fundResult.fundTxHash}
            </a>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="agent-bucket" className="mb-2 block text-sm font-semibold text-[#0B1E3F]">
              Bucket
            </label>
            <select
              id="agent-bucket"
              value={bucketId}
              onChange={(e) => setBucketId(e.target.value)}
              disabled={funding || buckets.length === 0}
              className={inputClass}
            >
              {buckets.length === 0 && <option value="">No buckets</option>}
              {buckets.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} — {b.balance} USDC
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="agent-amount" className="mb-2 block text-sm font-semibold text-[#0B1E3F]">
              Amount (USDC)
            </label>
            <input
              id="agent-amount"
              type="text"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              disabled={funding}
              placeholder="0.00"
              className={inputClass}
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={funding || buckets.length === 0}
          className="btn-3d w-full"
          style={{
            "--btn-bg": "#2A5CE6",
            "--btn-bg-hover": "#2450d1",
            "--btn-edge": "#1A3FA8",
            "--btn-edge-hover": "#17358f",
            color: "#ffffff",
          } as React.CSSProperties}
        >
          {funding ? "Funding…" : "Fund agent wallet"}
        </button>
      </form>

      {/* Policy */}
      <form
        onSubmit={submitPolicy}
        className="space-y-4 rounded-2xl border border-[#E5E9F2] bg-white p-5"
      >
        <div>
          <h2 className="text-sm font-semibold text-[#0B1E3F]">Agent spending limits</h2>
          <p className="mt-1 text-xs text-[#7C8CA6]">
            Enforced on-chain. Windows are fixed epochs aligned to the Unix epoch.
          </p>
        </div>

        {!isOwner && (
          <p className="rounded-xl border border-amber-100 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            Only the contract owner can change a policy. The owner is{" "}
            <span className="font-mono">{agentWallet.owner}</span>
            {walletAddress ? ` — this organization's wallet is ${walletAddress}.` : "."}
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

        <div>
          <label
            htmlFor="agent-address"
            className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-[#0B1E3F]"
          >
            Agent address
            <InfoTooltip>
              The public address of the wallet your agent uses to send transactions from the
              vault. Paste only a public address — never a private key or seed phrase.
            </InfoTooltip>
          </label>
          <input
            id="agent-address"
            type="text"
            value={agent}
            onChange={(e) => setAgent(e.target.value)}
            disabled={saving || !isOwner}
            placeholder="0x… agent's wallet address"
            aria-invalid={agentInvalid}
            aria-describedby="agent-address-help"
            className={agentInputClass}
          />
          <p
            id="agent-address-help"
            className={`mt-1.5 text-xs ${agentInvalid ? "text-red-600" : "text-[#7C8CA6]"}`}
          >
            {agentIsVault
              ? "That's the vault address above. Enter the agent's own wallet address instead."
              : agentInvalid
              ? "Enter a valid 0x… address (42 characters)."
              : "The wallet your agent signs with — not the vault address. The vault only lets this address spend, within the limits below."}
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

        <label className="flex items-center gap-2 text-sm text-[#0B1E3F]">
          <input
            type="checkbox"
            checked={restrictRecipients}
            onChange={(e) => setRestrictRecipients(e.target.checked)}
            disabled={saving || !isOwner}
          />
          Restrict payments to the allowlist
        </label>

        <div>
          <label htmlFor="agent-recipients" className="mb-2 block text-sm font-semibold text-[#0B1E3F]">
            Allowed recipients (optional)
          </label>
          <textarea
            id="agent-recipients"
            value={recipients}
            onChange={(e) => setRecipients(e.target.value)}
            disabled={saving || !isOwner}
            rows={2}
            placeholder="0x…, one per line or comma-separated"
            className={`${inputClass} font-mono`}
          />
        </div>

        <div>
          <label htmlFor="agent-instructions" className="mb-2 block text-sm font-semibold text-[#0B1E3F]">
            Instructions (optional, max 1024 bytes)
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
          Active after saving
        </label>

        <button
          type="submit"
          disabled={saving || !isOwner}
          className="btn-3d w-full"
          style={{
            "--btn-bg": "#2A5CE6",
            "--btn-bg-hover": "#2450d1",
            "--btn-edge": "#1A3FA8",
            "--btn-edge-hover": "#17358f",
            color: "#ffffff",
          } as React.CSSProperties}
        >
          {saving ? "Saving…" : "Save policy"}
        </button>
      </form>
    </div>
  );
}
