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
import AgentWalletForm from "./AgentWalletForm";
import AgentAccessToken from "./AgentAccessToken";
import CreateAgentWallet from "./CreateAgentWallet";
import FundVault from "./FundVault";

export const metadata: Metadata = {
  title: "Agent wallet",
};

export default async function AgentWalletPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.orgId) redirect("/login");

  const [wallet, ledgerAccounts, agentWalletAddress, agentAccess] = await Promise.all([
    prisma.wallet.findFirst({ where: { orgId: session.user.orgId } }),
    prisma.ledgerAccount.findMany({
      where: { orgId: session.user.orgId, archived: false },
      orderBy: { name: "asc" },
    }),
    getAgentWalletForOrg(session.user.orgId),
    prisma.agentWallet.findUnique({
      where: { orgId: session.user.orgId },
      select: {
        agentApiKeyPrefix: true,
        agentApiKeyCreatedAt: true,
        agentApiKeyLastUsedAt: true,
      },
    }),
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
    <div className="mx-auto w-full max-w-2xl space-y-8">
      <header>
        <h1 className="text-xl font-semibold text-[#0B1E3F]">Agent wallet</h1>
        <p className="mt-1.5 text-sm text-[#7C8CA6]">
          A dedicated on-chain vault your agent spends from.
        </p>
      </header>

      {!agentWalletAddress && <CreateAgentWallet hasOrgWallet={Boolean(wallet)} />}

      {readError && (
        <p className="rounded-xl border border-[#E5E9F2] px-4 py-3 text-sm text-[#7C8CA6]">
          {readError}
        </p>
      )}

      {agentWallet && (
        <>
          <section className="space-y-5">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="text-xs text-[#7C8CA6]">Vault balance</p>
                <p className="mt-1 text-3xl font-semibold tabular-nums tracking-[-0.02em] text-[#0B1E3F]">
                  {agentWallet.balance}
                  <span className="ml-1.5 text-base font-medium text-[#7C8CA6]">USDC</span>
                </p>
              </div>
              <FundVault buckets={buckets} />
            </div>

            <dl className="grid grid-cols-3 gap-4 border-t border-[#F2F4F8] pt-4">
              <div>
                <dt className="text-xs text-[#7C8CA6]">Total funded</dt>
                <dd className="mt-1 text-sm font-semibold tabular-nums text-[#0B1E3F]">
                  {agentWallet.totalFunded} USDC
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#7C8CA6]">Total spent</dt>
                <dd className="mt-1 text-sm font-semibold tabular-nums text-[#0B1E3F]">
                  {agentWallet.totalSpent} USDC
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#7C8CA6]">Status</dt>
                <dd className="mt-1 text-sm font-semibold text-[#0B1E3F]">
                  {agentWallet.paused ? "Paused" : "Active"}
                </dd>
              </div>
            </dl>
          </section>

          <section className="space-y-4 border-t border-[#F2F4F8] pt-6">
            <div>
              <h2 className="text-sm font-semibold text-[#0B1E3F]">Policy</h2>
              <p className="mt-1 text-xs text-[#7C8CA6]">
                On-chain limits for every spend.
              </p>
            </div>
            <AgentWalletForm
              walletAddress={wallet?.arcAddress ?? null}
              agentWallet={agentWallet}
            />
          </section>

          {agentAccess && (
            <section className="border-t border-[#F2F4F8] pt-6">
              <AgentAccessToken
                initialPrefix={agentAccess.agentApiKeyPrefix}
                initialCreatedAt={agentAccess.agentApiKeyCreatedAt?.toISOString() ?? null}
                initialLastUsedAt={agentAccess.agentApiKeyLastUsedAt?.toISOString() ?? null}
              />
            </section>
          )}
        </>
      )}
    </div>
  );
}
