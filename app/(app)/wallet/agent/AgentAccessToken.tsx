// app/(app)/wallet/agent/AgentAccessToken.tsx
"use client";

import { useState } from "react";
import { playCue } from "@/lib/sound";

function day(iso: string | null): string | null {
  return iso ? iso.slice(0, 10) : null;
}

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
    <div className="space-y-3 rounded-2xl border border-[#E5E9F2] bg-white p-5">
      <div>
        <h2 className="text-sm font-semibold text-[#0B1E3F]">Agent access</h2>
        <p className="mt-1 text-xs text-[#7C8CA6]">
          Your agent pays with this token. Comparta signs through Circle, so there is no private
          key to manage.
        </p>
      </div>

      {error && (
        <p className="rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
          {error}
        </p>
      )}

      {token ? (
        <div className="space-y-2 rounded-xl border border-amber-100 bg-amber-50 px-4 py-3">
          <p className="text-sm font-semibold text-amber-900">
            Copy this token now — it won&apos;t be shown again.
          </p>
          <div className="flex items-start gap-2">
            <code className="min-w-0 flex-1 break-all rounded-lg bg-white px-3 py-2 font-mono text-xs text-[#0B1E3F]">
              {token}
            </code>
            <button
              type="button"
              onClick={copy}
              className="btn-3d btn-3d--sm btn-3d--neutral shrink-0"
            >
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </div>
      ) : prefix ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E5E9F2] px-4 py-3">
          <div>
            <p className="font-mono text-sm text-[#0B1E3F]">{prefix}…</p>
            <p className="mt-0.5 text-xs text-[#7C8CA6]">
              {createdAt ? `Issued ${day(createdAt)}` : "Active token"}
              {lastUsedAt ? ` · last used ${day(lastUsedAt)}` : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={revoke}
            disabled={busy}
            className="text-xs font-semibold text-red-600 hover:underline disabled:opacity-50"
          >
            Revoke
          </button>
        </div>
      ) : (
        <p className="rounded-xl border border-dashed border-[#E5E9F2] px-4 py-3 text-sm text-[#7C8CA6]">
          No token yet. Create one when your agent is ready to start paying.
        </p>
      )}

      <button
        type="button"
        onClick={issue}
        disabled={busy}
        className="btn-3d w-full"
        style={{
          "--btn-bg": prefix ? "#0B1E3F" : "#2A5CE6",
          "--btn-bg-hover": prefix ? "#132c57" : "#2450d1",
          "--btn-edge": prefix ? "#06142b" : "#1A3FA8",
          "--btn-edge-hover": prefix ? "#040f1f" : "#17358f",
          color: "#ffffff",
        } as React.CSSProperties}
      >
        {busy
          ? "Working…"
          : token
            ? "Rotate token"
            : prefix
              ? "Rotate token"
              : "Generate token"}
      </button>

      {token && (
        <p className="text-xs text-[#7C8CA6]">
          Rotating replaces the token you just created. Store this one first.
        </p>
      )}
    </div>
  );
}
