// app/(app)/wallet/agent/page.tsx
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import type { Metadata } from "next";
import Image from "next/image";
import { ArrowUpRight, FileText } from "lucide-react";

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
import WithdrawVault from "./WithdrawVault";
import VaultControls from "./VaultControls";

export const metadata: Metadata = {
  title: "Agent wallet",
};

function VaultStat({ label, value, usdc }: { label: string; value: string; usdc?: boolean }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-[#7C8CA6]">{label}</p>
      <p className="mt-3 flex items-center gap-2 text-[20px] font-medium leading-none tracking-[-0.02em] text-[#0B1E3F] tabular-nums sm:text-[22px]">
        {usdc ? (
          <Image
            src="/usdc.png"
            alt="USDC"
            width={20}
            height={20}
            className="h-5 w-5 shrink-0 rounded-full"
          />
        ) : null}
        <span className="break-all">{value}</span>
      </p>
    </div>
  );
}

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
    <div className="mx-auto w-full max-w-[1000px] pb-16 pt-2 sm:pt-4">
      <header>
        <h1 className="text-[20px] font-medium leading-none tracking-[-0.02em] text-[#0B1E3F] sm:text-[22px]">
          Agent wallet
        </h1>
        <p className="mt-4 text-sm text-[#7C8CA6]">
          A vault your agent spends from.
        </p>
      </header>

      {!agentWalletAddress && (
        <div className="mt-12">
          <CreateAgentWallet hasOrgWallet={Boolean(wallet)} />
        </div>
      )}

      {readError && (
        <p className="mt-8 text-sm text-[#7C8CA6]">{readError}</p>
      )}

      {agentWallet && (
        <div className="mt-12 space-y-14">
          <section>
            <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
              <h2 className="text-lg font-medium tracking-[-0.01em] text-[#0B1E3F]">
                Vault
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <AgentWalletForm
                  walletAddress={wallet?.arcAddress ?? null}
                  agentWallet={agentWallet}
                />
                <WithdrawVault
                  buckets={buckets}
                  available={agentWallet.trackedBalance}
                  walletAddress={wallet?.arcAddress ?? ""}
                />
                <FundVault buckets={buckets} />
              </div>
            </div>

            <div className="rounded-2xl border border-[#E5E9F2] bg-white">
              <div className="grid gap-x-12 gap-y-10 px-6 py-8 sm:grid-cols-2 sm:px-9 sm:py-10">
                <VaultStat label="Vault balance" value={agentWallet.balance} usdc />
                <VaultStat label="Total funded" value={agentWallet.totalFunded} usdc />
                <VaultStat label="Total spent" value={agentWallet.totalSpent} usdc />
                <VaultStat
                  label="Status"
                  value={agentWallet.paused ? "Paused" : "Active"}
                />
              </div>
            </div>
          </section>

          <section>
            <div className="mb-5">
              <h2 className="text-lg font-medium tracking-[-0.01em] text-[#0B1E3F]">
                Controls
              </h2>
            </div>
            <VaultControls
              guardian={agentWallet.guardian}
              paused={agentWallet.paused}
              isOwner={
                Boolean(wallet) &&
                wallet!.arcAddress.toLowerCase() === agentWallet.owner.toLowerCase()
              }
            />
          </section>

          {agentAccess && (
            <section>
              <div className="mb-5">
                <h2 className="text-lg font-medium tracking-[-0.01em] text-[#0B1E3F]">
                  Access
                </h2>
              </div>
              <AgentAccessToken
                initialPrefix={agentAccess.agentApiKeyPrefix}
                initialCreatedAt={agentAccess.agentApiKeyCreatedAt?.toISOString() ?? null}
                initialLastUsedAt={agentAccess.agentApiKeyLastUsedAt?.toISOString() ?? null}
              />
            </section>
          )}
        </div>
      )}

      <a
        href="https://www.comparta.xyz/agent-wallet/SKILL.md"
        target="_blank"
        rel="noreferrer"
        className="group mt-12 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E5E9F2] bg-white px-5 py-4 transition-colors hover:border-[#C9D3E6] hover:bg-[#F7F8FB]"
      >
        <div className="flex min-w-0 items-center gap-3">
          <span
            aria-hidden="true"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#E5E9F2] bg-[#F7F8FB] text-[#7C8CA6]"
          >
            <FileText size={16} />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-medium text-[#0B1E3F]">
              Agent integration guide
            </p>
            <p className="mt-0.5 text-xs text-[#7C8CA6]">
              SKILL.md — how your agent checks its balance and spends within policy
            </p>
          </div>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[#2A5CE6]">
          View SKILL.md
          <ArrowUpRight
            aria-hidden="true"
            className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
          />
        </span>
      </a>
    </div>
  );
}
