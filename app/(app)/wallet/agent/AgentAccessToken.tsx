// app/(app)/wallet/agent/AgentAccessToken.tsx
"use client";

import { useState } from "react";
import { playCue } from "@/lib/sound";

function day(iso: string | null): string | null {
  return iso ? iso.slice(0, 10) : null;
}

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

export default function AgentAccessToken({
  initialPrefix,
  initialCreatedAt,
  initialLastUsedAt,
}: {
  initialPrefix: string | null;
  initialCreatedAt: string | null;
  initialLastUsedAt: string | null;
}) {
  const [prefix, setPrefix] = useState(initialPrefix);
  const [createdAt, setCreatedAt] = useState(initialCreatedAt);
  const [lastUsedAt, setLastUsedAt] = useState(initialLastUsedAt);
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function issue() {
    setBusy(true);
    setError(null);
    playCue("tick");
    try {
      const res = await fetch("/api/agent-wallet/token", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not create the agent token.");
        playCue("error");
        return;
      }
      setToken(data.token);
      setPrefix(data.prefix);
      setCreatedAt(new Date().toISOString());
      setLastUsedAt(null);
      setCopied(false);
      playCue("success");
    } catch {
      setError("Could not create the agent token.");
      playCue("error");
    } finally {
      setBusy(false);
    }
  }

  async function revoke() {
    if (
      !window.confirm(
        "Revoke the agent token? The agent will not be able to pay until you issue a new one."
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    playCue("tick");
    try {
      const res = await fetch("/api/agent-wallet/token", { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not revoke the agent token.");
        playCue("error");
        return;
      }
      setToken(null);
      setPrefix(null);
      setCreatedAt(null);
      setLastUsedAt(null);
      playCue("success");
    } catch {
      setError("Could not revoke the agent token.");
      playCue("error");
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!token) return;
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard unavailable — the token is still visible to copy manually.
    }
  }

  return (
    <div className="rounded-2xl border border-[#E5E9F2] bg-white px-6 py-8 sm:px-9 sm:py-10">
      {error && (
        <p className="mb-4 text-sm text-red-600" role="alert">
          {error}
        </p>
      )}

      {token ? (
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded-xl border border-[#E5E9F2] px-4 py-3 font-mono text-xs text-[#0B1E3F]">
              {token}
            </code>
            <button
              type="button"
              onClick={copy}
              className="btn-3d btn-3d--sm shrink-0"
              style={secondaryButtonStyle}
            >
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[#7C8CA6]">
              Copy this token now. It won&apos;t be shown again.
            </p>
            <button
              type="button"
              onClick={issue}
              disabled={busy}
              className="text-xs font-medium text-[#7C8CA6] transition-colors hover:text-[#0B1E3F] disabled:opacity-50"
            >
              {busy ? "Working…" : "Rotate"}
            </button>
          </div>
        </div>
      ) : prefix ? (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="font-mono text-sm text-[#0B1E3F]">{prefix}…</p>
            <p className="mt-1 text-xs text-[#7C8CA6]">
              {createdAt ? `Issued ${day(createdAt)}` : "Active"}
              {lastUsedAt ? ` · Last used ${day(lastUsedAt)}` : ""}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={issue}
              disabled={busy}
              className="btn-3d btn-3d--sm"
              style={secondaryButtonStyle}
            >
              {busy ? "Working…" : "Rotate"}
            </button>
            <button
              type="button"
              onClick={revoke}
              disabled={busy}
              className="rounded-xl px-3 py-2 text-xs font-medium text-[#7C8CA6] transition-colors hover:text-red-600 disabled:opacity-50"
            >
              Revoke
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <p className="text-sm text-[#7C8CA6]">No token yet.</p>
          <button
            type="button"
            onClick={issue}
            disabled={busy}
            className="btn-3d btn-3d--sm"
            style={primaryButtonStyle}
          >
            {busy ? "Working…" : "Generate token"}
          </button>
        </div>
      )}
    </div>
  );
}
