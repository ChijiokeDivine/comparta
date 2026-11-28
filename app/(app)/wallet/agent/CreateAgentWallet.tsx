// app/(app)/wallet/agent/CreateAgentWallet.tsx
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import InfoTooltip from "@/app/components/InfoTooltip";
import { playCue } from "@/lib/sound";

export default function CreateAgentWallet({ hasOrgWallet }: { hasOrgWallet: boolean }) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    setCreating(true);
    setError(null);
    playCue("tick");
    try {
      const res = await fetch("/api/agent-wallet/provision", {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not create the agent wallet.");
        playCue("error");
        return;
      }
      playCue("success");
      router.refresh();
    } catch {
      setError("Could not create the agent wallet.");
      playCue("error");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="space-y-4 rounded-2xl border border-dashed border-[#E5E9F2] bg-white px-5 py-8 text-center">
      <div>
        <h2 className="text-sm font-semibold text-[#0B1E3F]">Create your agent wallet</h2>
        <p className="mx-auto mt-1 max-w-md text-sm text-[#7C8CA6]">
          Deploys a dedicated Agent Wallet.
          <InfoTooltip>
            Your wallet pays the deployment gas; only your organization can set policies or
            withdraw from it.
          </InfoTooltip>
        </p>
      </div>

      {error && (
        <p className="mx-auto max-w-md rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
          {error}
        </p>
      )}

      {hasOrgWallet ? (
        <button
          type="button"
          onClick={create}
          disabled={creating}
          className="btn-3d w-full max-w-xs"
          style={{
            "--btn-bg": "#2A5CE6",
            "--btn-bg-hover": "#2450d1",
            "--btn-edge": "#1A3FA8",
            "--btn-edge-hover": "#17358f",
            color: "#ffffff",
          } as React.CSSProperties}
        >
          {creating ? "Creating…" : "Create agent wallet"}
        </button>
      ) : (
        <p className="text-sm text-[#7C8CA6]">
          No wallet has been provisioned for this organization yet.
        </p>
      )}
    </div>
  );
}
