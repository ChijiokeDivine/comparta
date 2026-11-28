// app/(app)/wallet/agent/page.tsx
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import type { Metadata } from "next";

import {
  AgentWalletError,
  getAgentWalletForOrg,
  readAgentWalletState,
} from "@/lib/agentWallet";
import { authOptions } from "@/lib/auth/auth";
import { toDecimalString } from "@/lib/circle/amount";
import { prisma } from "@/lib/db/prisma";
import { getBalance } from "@/lib/ledger/engine";
import InfoTooltip from "@/app/components/InfoTooltip";
import AgentWalletForm from "./AgentWalletForm";
import CreateAgentWallet from "./CreateAgentWallet";
import CopyAddressButton from "../_components/CopyAddressButton";

export const metadata: Metadata = {
  title: "Agent wallet",
};

export default async function AgentWalletPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.orgId) redirect("/login");

  const [wallet, ledgerAccounts, agentWalletAddress] = await Promise.all([
    prisma.wallet.findFirst({ where: { orgId: session.user.orgId } }),
    prisma.ledgerAccount.findMany({
      where: { orgId: session.user.orgId, archived: false },
      orderBy: { name: "asc" },
    }),
    getAgentWalletForOrg(session.user.orgId),
  ]);

  const buckets = await Promise.all(
    ledgerAccounts.map(async (a) => ({
      id: a.id,
      name: a.name,
      balance: toDecimalString(await getBalance(a.id)),
    }))
  );

  let agentWallet: Awaited<ReturnType<typeof readAgentWalletState>> | null = null;
  let readError: string | null = null;
  if (agentWalletAddress) {
    try {
      agentWallet = await readAgentWalletState(agentWalletAddress);
    } catch (err) {
      readError =
        err instanceof AgentWalletError && err.code === "NOT_CONFIGURED"
          ? "The agent wallet factory is not configured for this environment."
          : "Could not read the agent wallet from Arc. Check the RPC configuration.";
      console.error("[agent-wallet/page] read failed", err);
    }
  }

  return (
    <div className="mx-auto w-full max-w-2xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-[#0B1E3F]">Agent wallet</h1>
        <p className="mt-1.5 text-sm text-[#7C8CA6]">
          Fund your organization&apos;s on-chain agent vault from a bucket.
        </p>
      </div>

      {!agentWalletAddress && (
        <CreateAgentWallet hasOrgWallet={Boolean(wallet)} />
      )}

      {agentWallet && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E5E9F2] bg-white p-5">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#7C8CA6]">
              Agent vault address
              <InfoTooltip>
                The on-chain vault that holds the USDC your agents can spend. This is not an
                agent — each agent signs with its own wallet address, which you authorize in
                the policy below.
              </InfoTooltip>
            </div>
            <p className="mt-1 break-all font-mono text-sm text-[#0B1E3F]">{agentWallet.address}</p>
          </div>
          <CopyAddressButton address={agentWallet.address} />
        </div>
      )}

      {readError && (
        <div className="rounded-2xl border border-dashed border-[#E5E9F2] bg-white px-5 py-8 text-center text-sm text-[#7C8CA6]">
          {readError}
        </div>
      )}

      {agentWallet && (
        <div className="grid grid-cols-2 gap-3 rounded-2xl border border-[#E5E9F2] bg-white p-4 text-sm sm:grid-cols-4">
          <div>
            <p className="text-xs text-[#7C8CA6]">Vault balance</p>
            <p className="font-semibold tabular-nums text-[#0B1E3F]">{agentWallet.balance} USDC</p>
          </div>
          <div>
            <p className="text-xs text-[#7C8CA6]">Total funded</p>
            <p className="font-semibold tabular-nums text-[#0B1E3F]">{agentWallet.totalFunded} USDC</p>
          </div>
          <div>
            <p className="text-xs text-[#7C8CA6]">Total spent</p>
            <p className="font-semibold tabular-nums text-[#0B1E3F]">{agentWallet.totalSpent} USDC</p>
          </div>
          <div>
            <p className="text-xs text-[#7C8CA6]">Status</p>
            <p className="font-semibold text-[#0B1E3F]">{agentWallet.paused ? "Paused" : "Active"}</p>
          </div>
        </div>
      )}

      {agentWallet && (
        <AgentWalletForm
          walletAddress={wallet?.arcAddress ?? null}
          agentWallet={agentWallet}
          buckets={buckets}
        />
      )}
    </div>
  );
}
