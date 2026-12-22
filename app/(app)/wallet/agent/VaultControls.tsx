// app/(app)/wallet/agent/VaultControls.tsx
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { playCue } from "@/lib/sound";

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

const inputClass =
  "w-full rounded-xl border border-[#E5E9F2] bg-white px-4 py-3 text-sm text-[#0B1E3F] placeholder:text-[#B7C2D6] focus:border-[#2A5CE6] focus:outline-none disabled:opacity-50";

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

type Pending = "save-guardian" | "remove-guardian" | "pause" | null;

export default function VaultControls({
  guardian: initialGuardian,
  paused: initialPaused,
  isOwner,
}: {
  guardian: string | null;
  paused: boolean;
  isOwner: boolean;
}) {
  const router = useRouter();
  const [guardian, setGuardian] = useState<string | null>(initialGuardian);
  const [paused, setPaused] = useState(initialPaused);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState<Pending>(null);
  const [guardianError, setGuardianError] = useState<string | null>(null);
  const [pauseError, setPauseError] = useState<string | null>(null);
  const [guardianTx, setGuardianTx] = useState<string | null>(null);
  const [pauseTx, setPauseTx] = useState<string | null>(null);

  function startEditing() {
    setDraft(guardian ?? "");
    setEditing(true);
    setGuardianError(null);
    setGuardianTx(null);
    playCue("tick");
  }

  function cancelEditing() {
    setEditing(false);
    setDraft("");
    setGuardianError(null);
  }

  async function submitGuardian(e: React.FormEvent) {
    e.preventDefault();
    setGuardianError(null);
    setGuardianTx(null);

    const address = draft.trim();
    if (!ADDRESS_RE.test(address)) {
      setGuardianError("Enter a valid 0x address.");
      playCue("error");
      return;
    }

    setPending("save-guardian");
    playCue("tick");
    try {
      const res = await fetch("/api/agent-wallet/guardian", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({ guardian: address }),
      });
      const data = await res.json();
      if (!res.ok) {
        setGuardianError(data.error ?? "Could not update the guardian.");
        playCue("error");
        return;
      }
      setGuardian(data.guardian);
      setGuardianTx(data.explorerUrl);
      setEditing(false);
      setDraft("");
      playCue("success");
      router.refresh();
    } catch {
      setGuardianError("Could not update the guardian. Please try again.");
      playCue("error");
    } finally {
      setPending(null);
    }
  }

  async function removeGuardian() {
    if (
      !window.confirm(
        "Remove the guardian? They will no longer be able to pause the vault."
      )
    ) {
      return;
    }
    setGuardianError(null);
    setGuardianTx(null);
    setPending("remove-guardian");
    playCue("tick");
    try {
      const res = await fetch("/api/agent-wallet/guardian", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({ guardian: null }),
      });
      const data = await res.json();
      if (!res.ok) {
        setGuardianError(data.error ?? "Could not remove the guardian.");
        playCue("error");
        return;
      }
      setGuardian(null);
      setGuardianTx(data.explorerUrl);
      playCue("success");
      router.refresh();
    } catch {
      setGuardianError("Could not remove the guardian. Please try again.");
      playCue("error");
    } finally {
      setPending(null);
    }
  }

  async function togglePaused() {
    const next = !paused;
    if (
      !window.confirm(
        next
          ? "Pause the vault? Agents will not be able to pay until you resume."
          : "Resume the vault? Agents can pay again under their policy."
      )
    ) {
      return;
    }
    setPauseError(null);
    setPauseTx(null);
    setPending("pause");
    playCue("tick");
    try {
      const res = await fetch("/api/agent-wallet/pause", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({ paused: next }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPauseError(data.error ?? "Could not update the vault status.");
        playCue("error");
        return;
      }
      setPaused(data.paused);
      setPauseTx(data.explorerUrl);
      playCue("success");
      router.refresh();
    } catch {
      setPauseError("Could not update the vault status. Please try again.");
      playCue("error");
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="rounded-2xl border border-[#E5E9F2] bg-white px-6 sm:px-9">
      <div className="divide-y divide-[#F2F4F8]">
        {/* Guardian */}
        <div className="py-7 sm:py-8">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-[#0B1E3F]">Guardian</p>
              <p className="mt-1 max-w-md text-xs leading-relaxed text-[#7C8CA6]">
                Can pause the vault in an emergency. Only the owner can unpause.
              </p>
              <p
                className={`mt-3 break-all font-mono text-xs ${
                  guardian ? "text-[#3E4A6B]" : "text-[#7C8CA6]"
                }`}
              >
                {guardian ?? "Not set"}
              </p>
            </div>

            {isOwner && !editing && (
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={startEditing}
                  disabled={pending !== null}
                  className="btn-3d btn-3d--sm"
                  style={secondaryButtonStyle}
                >
                  {guardian ? "Change" : "Set guardian"}
                </button>
                {guardian && (
                  <button
                    type="button"
                    onClick={removeGuardian}
                    disabled={pending !== null}
                    className="rounded-xl px-3 py-2 text-xs font-medium text-[#7C8CA6] transition-colors hover:text-red-600 disabled:opacity-50"
                  >
                    {pending === "remove-guardian" ? "Removing…" : "Remove"}
                  </button>
                )}
              </div>
            )}
          </div>

          {isOwner && editing && (
            <form onSubmit={submitGuardian} className="mt-5 space-y-3">
              <div>
                <label htmlFor="agent-guardian" className="mb-2 block text-xs text-[#7C8CA6]">
                  Guardian address
                </label>
                <input
                  id="agent-guardian"
                  type="text"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  disabled={pending !== null}
                  placeholder="0x…"
                  autoFocus
                  spellCheck={false}
                  autoComplete="off"
                  className={`${inputClass} font-mono`}
                />
              </div>
              {guardianError && (
                <p className="text-sm text-red-600" role="alert">
                  {guardianError}
                </p>
              )}
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={pending !== null}
                  className="btn-3d btn-3d--sm"
                  style={primaryButtonStyle}
                >
                  {pending === "save-guardian" ? "Saving…" : "Save guardian"}
                </button>
                <button
                  type="button"
                  onClick={cancelEditing}
                  disabled={pending !== null}
                  className="rounded-xl px-3 py-2 text-xs font-medium text-[#7C8CA6] transition-colors hover:text-[#0B1E3F] disabled:opacity-50"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {!editing && guardianError && (
            <p className="mt-3 text-sm text-red-600" role="alert">
              {guardianError}
            </p>
          )}
          {!editing && guardianTx && (
            <a
              href={guardianTx}
              target="_blank"
              rel="noreferrer"
              className="mt-3 inline-block text-xs text-[#7C8CA6] underline"
            >
              View transaction
            </a>
          )}
        </div>

        {/* Pause */}
        <div className="py-7 sm:py-8">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-[#0B1E3F]">Vault status</p>
              <p className="mt-1 max-w-md text-xs leading-relaxed text-[#7C8CA6]">
                Pausing blocks agent payments. Owner withdrawals still work.
              </p>
              <p className="mt-3 text-xs text-[#7C8CA6]">
                Currently{" "}
                <span className="font-medium text-[#0B1E3F]">
                  {paused ? "Paused" : "Active"}
                </span>
              </p>
            </div>
            {isOwner && (
              <button
                type="button"
                onClick={togglePaused}
                disabled={pending !== null}
                className="btn-3d btn-3d--sm shrink-0"
                style={paused ? primaryButtonStyle : secondaryButtonStyle}
              >
                {pending === "pause" ? "Working…" : paused ? "Resume vault" : "Pause vault"}
              </button>
            )}
          </div>
          {pauseError && (
            <p className="mt-3 text-sm text-red-600" role="alert">
              {pauseError}
            </p>
          )}
          {pauseTx && (
            <a
              href={pauseTx}
              target="_blank"
              rel="noreferrer"
              className="mt-3 inline-block text-xs text-[#7C8CA6] underline"
            >
              View transaction
            </a>
          )}
        </div>

        {!isOwner && (
          <p className="py-5 text-xs text-[#7C8CA6]">
            Only the vault owner can change these controls.
          </p>
        )}
      </div>
    </div>
  );
}
