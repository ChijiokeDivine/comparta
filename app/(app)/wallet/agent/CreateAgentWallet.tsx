// app/(app)/wallet/agent/CreateAgentWallet.tsx
"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import InfoTooltip from "@/app/components/InfoTooltip";
import { playCue } from "@/lib/sound";

const emptySubscribe = () => () => {};

export default function CreateAgentWallet({ hasOrgWallet }: { hasOrgWallet: boolean }) {
  const router = useRouter();
  const mounted = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const [confirmOpen, setConfirmOpen] = useState(false);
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

  useEffect(() => {
    if (!confirmOpen) return;

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setConfirmOpen(false);
    };
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";

    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [confirmOpen]);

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
          onClick={() => setConfirmOpen(true)}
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

      {mounted && confirmOpen
        ? createPortal(
            <div
              className="fixed inset-0 z-[9999] flex items-end justify-center sm:items-center sm:p-4"
              role="dialog"
              aria-modal="true"
              aria-labelledby="create-agent-title"
            >
              <button
                type="button"
                aria-label="Cancel"
                onClick={() => setConfirmOpen(false)}
                className="absolute inset-0 cursor-default bg-black/40 backdrop-blur-[2px] animate-[fadeIn_.15s_ease]"
                tabIndex={-1}
              />

              <div className="relative w-full rounded-t-2xl bg-white px-6 pb-6 pt-5 shadow-[0_24px_80px_-20px_rgba(11,30,63,0.35)] animate-[popIn_.18s_ease] sm:max-w-sm sm:rounded-2xl sm:pt-6">
                <h2
                  id="create-agent-title"
                  className="text-sm font-semibold text-[#0B1E3F]"
                >
                  Create agent wallet?
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-[#7C8CA6]">
                  A dedicated agent wallet will be deployed. Your organization wallet pays
                  the gas.
                </p>

                <div className="mt-5 flex gap-2.5">
                  <button
                    type="button"
                    onClick={() => setConfirmOpen(false)}
                    className="flex-1 rounded-xl border border-[#E5E9F2] bg-white px-4 py-2.5 text-sm font-medium text-[#3E4A6B] transition-colors hover:bg-[#F7F8FB]"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmOpen(false);
                      void create();
                    }}
                    className="flex-1 rounded-xl bg-[#2A5CE6] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#2450d1]"
                  >
                    Confirm
                  </button>
                </div>
              </div>
            </div>,
            document.body
          )
        : null}
    </div>
  );
}
