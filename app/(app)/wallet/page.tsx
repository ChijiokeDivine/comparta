// app/(app)/wallet/page.tsx
import Link from "next/link";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth/auth";
import { prisma } from "@/lib/db/prisma";
import { getNetworkProfile, resolveAppNetwork } from "@/lib/config/network";
import { toDecimalString } from "@/lib/circle/amount";
import { readOrgReconciliation } from "@/lib/reconciliation/ledgerOnchain";
import { formatMoney, formatUsdcExact } from "@/app/invoices/_components/format";
import { StatusPill } from "@/app/components/StatusPill";
import CopyAddressButton from "./_components/CopyAddressButton";
import CreateWalletButton from "./_components/CreateWalletButton";
import DepositButton from "./_components/DepositButton";
import WithdrawUnifiedButton from "./_components/WithdrawUnifiedButton";
import InfoTooltip from "@/app/components/InfoTooltip";
import type { Metadata } from "next";
import Image from "next/image";

export const metadata: Metadata = {
  title: "Wallet",
};

export default async function WalletPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.orgId) redirect("/login");

  const [org, wallet, reconciliation] = await Promise.all([
    prisma.organization.findUnique({ where: { id: session.user.orgId }, select: { kybStatus: true } }),
    // Active-chain only: a leftover wallet from another network is unusable
    // here (Circle cannot sign for it), so treat it as "not provisioned".
    prisma.wallet.findFirst({
      where: { orgId: session.user.orgId, chain: getNetworkProfile(resolveAppNetwork()).chain },
    }),
    // One source of truth for the whole screen: buckets, live Arc plain,
    // Unified Balance, other chains, and the resulting drift. Registration-
    // only chain probes keep this page fast; the background sweep does the
    // exhaustive check.
    readOrgReconciliation(session.user.orgId, { includeAllDepositChains: false }),
  ]);
  if (!org) redirect("/login");

  const bucketBalances = reconciliation.buckets
    .filter((b) => !b.archived)
    .map((b) => ({
      id: b.id,
      name: b.name,
      type: b.type,
      balance: toDecimalString(b.balance),
    }));

  const ledgerTotal = toDecimalString(reconciliation.activeLedgerTotal);
  const onchainUsdc =
    reconciliation.arcPlain === null ? null : toDecimalString(reconciliation.arcPlain);
  const ubConfirmed =
    reconciliation.unifiedConfirmed === null ? null : toDecimalString(reconciliation.unifiedConfirmed);
  const ubPending =
    reconciliation.unifiedPending === null ? null : toDecimalString(reconciliation.unifiedPending);
  const totalControlled =
    reconciliation.totalControlled === null ? null : toDecimalString(reconciliation.totalControlled);
  const driftUsdc = reconciliation.drift === null ? null : toDecimalString(reconciliation.drift);
  const hasDrift =
    reconciliation.status === "ledger_ahead" || reconciliation.status === "onchain_ahead";
  const fundsOutsideSettlement = reconciliation.fundsLocation === "outside_settlement";
  const fundsMissing = reconciliation.fundsLocation === "missing";
  const readIncomplete = !reconciliation.complete;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h1 className="text-xl font-semibold text-[#0B1E3F]">Wallet</h1>
        <div className="flex flex-wrap items-center gap-2">
          {wallet ? (
            <>
              <DepositButton address={wallet.arcAddress} />
           
              <Link
                href="/wallet/unified-balance/deposit"
                className="btn-3d btn-3d--sm"
                style={secondaryBtnStyle}
              >
                Fund Unified Balance
              </Link>
              <WithdrawUnifiedButton
                buckets={bucketBalances}
                confirmed={ubConfirmed ?? "0"}
              />
              <Link href="/wallet/transfer" className="btn-3d btn-3d--sm" style={sendBtnStyle}>
                Send
              </Link>
            </>
          ) : (
            <CreateWalletButton />
          )}
        </div>
      </div>

      {wallet ? (
        <div className="rounded-2xl border border-[#E5E9F2] bg-white p-5 space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div>
              <div className="md:text-sm text-xs font-medium text-[#7C8CA6] mb-2 inline-flex items-center gap-1.5">
                Deposit address
                <InfoTooltip>
                  Also accepts USDC directly on Ethereum Sepolia, Base Sepolia, and Arbitrum
                  Sepolia — deposits on any of these are detected and added to your balance
                  automatically, usually within a few minutes.
                </InfoTooltip>
              </div>
              <p className="md:text-sm text-sm font-mono text-[#0B1E3F] break-all">{wallet.arcAddress}</p>
            </div>
            <div className="flex items-center gap-2">
              <CopyAddressButton address={wallet.arcAddress} />
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 pt-4 border-t border-[#F2F4F8]">
            <div>
              <div className="md:text-sm text-xs font-medium text-[#7C8CA6] mb-2 inline-flex items-center gap-1.5">
                Ledger total (buckets)
                <InfoTooltip>
                  Your buckets are backed by USDC held on Arc. Moving money into Unified
                  Balance debits the source bucket; the reconciled view is kept in lockstep
                  with the live Arc balance.
                </InfoTooltip>
              </div>
              <p className="md:text-lg text-sm font-semibold text-[#0B1E3F] tabular-nums inline-flex items-center gap-1.5">
                <Image
                  src="/usdc.png"
                  alt="USDC"
                  width={15}
                  height={15}
                  className="rounded-full shrink-0"
                />
                {formatUsdcExact(ledgerTotal)}
              </p>
            </div>
            <div>
              <p className="md:text-sm text-xs font-medium text-[#7C8CA6] mb-2">Onchain USDC (Arc)</p>
              <p className="md:text-lg text-sm font-semibold text-[#0B1E3F] tabular-nums inline-flex items-center gap-1.5">
                <Image
                  src="/usdc.png"
                  alt="USDC"
                  width={15}
                  height={15}
                  className="rounded-full shrink-0"
                />
                {onchainUsdc !== null ? formatUsdcExact(onchainUsdc) : "—"}
              </p>
            </div>
            <div>
              <div className="md:text-sm text-xs font-medium text-[#7C8CA6] mb-2 inline-flex items-center gap-1.5">
                Unified Balance
                <InfoTooltip>
                  USDC deposited into Circle Gateway. This is what funds cross-chain sends
                  (Ethereum, Base, Arbitrum, HyperEVM). Plain onchain USDC is not spendable
                  cross-chain until you fund Unified Balance. It lives outside your buckets.
                </InfoTooltip>
              </div>
              <p className="md:text-lg text-sm font-semibold text-[#0B1E3F] tabular-nums flex items-center gap-1.5">
                <Image
                  src="/usdc.png"
                  alt="USDC"
                  width={15}
                  height={15}
                  className="rounded-full shrink-0"
                />
                {ubConfirmed !== null ? formatUsdcExact(ubConfirmed) : "—"}
              </p>
              {ubPending !== null && ubPending !== "0" && ubPending !== "0.000000" && (
                <p className="md:text-sm text-xs text-[#7C8CA6] mt-1">
                  + {formatUsdcExact(ubPending)} pending
                </p>
              )}
            </div>
            <div>
              <div className="md:text-sm text-xs font-medium text-[#7C8CA6] mb-2 inline-flex items-center gap-1.5">
                Total controlled
                <InfoTooltip>
                  Arc plain + Unified Balance + plain USDC on every other connected chain.
                  This is the total the reconciliation job verifies your buckets against.
                </InfoTooltip>
              </div>
              <p className="md:text-lg text-sm font-semibold text-[#0B1E3F] tabular-nums flex items-center gap-1.5">
                <Image
                  src="/usdc.png"
                  alt="USDC"
                  width={15}
                  height={15}
                  className="rounded-full shrink-0"
                />
                {totalControlled !== null ? formatUsdcExact(totalControlled) : "—"}
              </p>
            </div>
          </div>

          <p className="text-[11px] leading-relaxed text-[#7C8CA6]">
            Buckets are backed by Arc USDC, so the ledger total and the live Arc balance
            should match. Unified Balance is a separate cross-chain pool; &quot;Total
            controlled&quot; is Arc + Unified Balance + any other connected chain.
          </p>

          {hasDrift && (
            <div
              className={`rounded-xl border px-4 py-3 text-xs leading-relaxed ${
                fundsMissing || readIncomplete
                  ? "border-amber-200 bg-amber-50 text-amber-800"
                  : "border-sky-200 bg-sky-50 text-sky-800"
              }`}
            >
              {readIncomplete ? (
                <>
                  We couldn&apos;t verify every balance right now
                  {reconciliation.errors.length ? ` (${reconciliation.errors.length} read error${reconciliation.errors.length === 1 ? "" : "s"})` : ""}.
                  Your buckets are unchanged; the reconciliation job will retry automatically.
                </>
              ) : fundsMissing ? (
                <>
                  Your buckets are ahead of Arc by{" "}
                  <strong>{formatUsdcExact(driftUsdc!.replace(/^-/, ""))} USDC</strong>, and that
                  amount isn&apos;t in Unified Balance or on any connected chain. Our team has been
                  notified — please don&apos;t move more funds until this is resolved.
                </>
              ) : fundsOutsideSettlement ? (
                <>
                  Your buckets differ from Arc by{" "}
                  <strong>{formatUsdcExact(driftUsdc!.replace(/^-/, ""))} USDC</strong>. The money is
                  safely in {reconciliation.unifiedConfirmed !== null && reconciliation.unifiedConfirmed > 0n
                    ? "Unified Balance / another connected chain"
                    : "another connected chain"}
                  ; the reconciliation job will align the buckets automatically within a few
                  minutes. Total controlled: <strong>{totalControlled !== null ? formatUsdcExact(totalControlled) : "—"} USDC</strong>.
                </>
              ) : (
                <>
                  Arc holds{" "}
                  <strong>{formatUsdcExact(driftUsdc!.replace(/^-/, ""))} USDC</strong> more than your
                  buckets. The reconciliation job is booking the difference now.
                </>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-2xl border border-dashed border-[#E5E9F2] bg-white px-5 py-8 text-center text-sm text-[#7C8CA6]">
          <p>No wallet has been provisioned for this organization yet.</p>
          <p className="mt-1">Create one to start sending and receiving USDC.</p>
          <CreateWalletButton className="mt-4" />
        </div>
      )}

      <div>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-[#0B1E3F]">Buckets</h2>
          <Link href="/wallet/transfers" className="text-sm font-medium text-[#2A5CE6] hover:underline">
            View transfers
          </Link>
        </div>
        {bucketBalances.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#E5E9F2] bg-white px-5 py-6 text-center text-sm text-[#7C8CA6]">
            No buckets yet.
          </div>
        ) : (
          <div className="rounded-2xl border border-[#E5E9F2] bg-white divide-y divide-[#F2F4F8]">
            {bucketBalances.map((b) => (
              <Link
                key={b.id}
                href={`/buckets/${b.id}`}
                className="flex items-center justify-between px-5 py-3.5 hover:bg-[#F7F8FB] transition-colors"
              >
                <div className="flex items-center gap-3">
                  <span className="md:text-sm text-xs font-medium text-[#0B1E3F]">{b.name}</span>
                  <StatusPill value={b.type} />
                </div>
                <span className="md:text-sm text-sm font-semibold text-[#0B1E3F] tabular-nums">
                  {formatMoney(b.balance)}
                </span>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

const sendBtnStyle = {
  "--btn-bg": "#2A5CE6",
  "--btn-bg-hover": "#2450d1",
  "--btn-edge": "#1A3FA8",
  "--btn-edge-hover": "#17358f",
  color: "#ffffff",
} as React.CSSProperties;

const secondaryBtnStyle = {
  "--btn-bg": "#ffffff",
  "--btn-bg-hover": "#F7F8FB",
  "--btn-edge": "#D0D5E0",
  "--btn-edge-hover": "#B8BFC9",
  color: "#0B1E3F",
  border: "1px solid #E5E9F2",
} as React.CSSProperties;
