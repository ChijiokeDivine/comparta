// app/(app)/wallet/page.tsx
import Link from "next/link";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth/auth";
import { prisma } from "@/lib/db/prisma";
import { getNetworkProfile, resolveAppNetwork } from "@/lib/config/network";
import { toDecimalString } from "@/lib/circle/amount";
import { ensureWalletDerivedOnDepositChains } from "@/lib/circle/wallets";
import { chainLogo } from "@/lib/config/chainLogos";
import { readOrgReconciliation } from "@/lib/reconciliation/ledgerOnchain";
import { formatMoney } from "@/app/invoices/_components/format";
import { StatusPill } from "@/app/components/StatusPill";
import AssetReceiveButton from "./_components/AssetReceiveButton";
import AssetOfframpAction from "./_components/AssetOfframpAction";
import CopyAddressButton from "./_components/CopyAddressButton";
import CreateWalletButton from "./_components/CreateWalletButton";
import DepositButton from "./_components/DepositButton";
import WithdrawUnifiedButton from "./_components/WithdrawUnifiedButton";
import InfoTooltip from "@/app/components/InfoTooltip";
import { isPajOfframpWalletChain } from "@/lib/config/pajChains";
import { getPajUnavailableReason } from "@/lib/paj/config";
import type { Chain } from "@/app/generated/prisma/client";
import type { Metadata } from "next";
import Image from "next/image";

export const metadata: Metadata = {
  title: "Wallet",
};

/** USDC for this page: 3 decimals max, trailing zeros trimmed. */
function formatUsdc3(decimalString: string): string {
  const negative = decimalString.startsWith("-");
  const unsigned = negative ? decimalString.slice(1) : decimalString;
  const [whole, frac = ""] = unsigned.split(".");
  const grouped = (whole || "0").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const trimmedFrac = frac.padEnd(3, "0").slice(0, 3).replace(/0+$/, "");
  return `${negative ? "-" : ""}${grouped}${trimmedFrac ? `.${trimmedFrac}` : ""}`;
}

function truncateAddress(address: string): string {
  if (address.length <= 12) return address;
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

function BalanceStat({
  label,
  value,
  tooltip,
  note,
}: {
  label: string;
  value: string;
  tooltip?: React.ReactNode;
  note?: React.ReactNode;
}) {
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1.5 text-xs text-[#7C8CA6]">
        <span>{label}</span>
        {tooltip ? <InfoTooltip>{tooltip}</InfoTooltip> : null}
      </div>
      <p className="mt-3 flex items-center gap-2 text-[26px] font-medium leading-none tracking-[-0.02em] text-[#0B1E3F] tabular-nums sm:text-[28px]">
        <Image
          src="/usdc.png"
          alt="USDC"
          width={20}
          height={20}
          className="h-5 w-5 shrink-0 rounded-full"
        />
        <span className="break-all">{value}</span>
      </p>
      {note ? (
        <p className="mt-2 text-xs text-[#7C8CA6]">{note}</p>
      ) : null}
    </div>
  );
}

export default async function WalletPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.orgId) redirect("/login");

  const networkProfile = getNetworkProfile(resolveAppNetwork());

  const [org, wallet, reconciliation] = await Promise.all([
    prisma.organization.findUnique({ where: { id: session.user.orgId }, select: { kybStatus: true } }),
    // Active-chain only: a leftover wallet from another network is unusable
    // here (Circle cannot sign for it), so treat it as "not provisioned".
    prisma.wallet.findFirst({
      where: { orgId: session.user.orgId, chain: networkProfile.chain },
      include: { chainRegistrations: true },
    }),
    // One source of truth for the whole screen: buckets, live Arc plain,
    // Unified Balance, plain balances on every asset chain (Circle first,
    // RPC fallback), and the resulting drift.
    readOrgReconciliation(session.user.orgId, { includeAllDepositChains: true }),
  ]);
  if (!org) redirect("/login");

  // Existing wallets may predate one of the newly wired asset chains. Derive
  // them in the background so Circle can sign on those chains (sends and
  // explicit Fund Unified Balance deposits); new wallets are derived at
  // provision.
  if (wallet) {
    const registeredChains = new Set(wallet.chainRegistrations.map((r) => r.chain));
    const derivableChains = [
      ...networkProfile.depositSourceChains,
      ...networkProfile.plainAssetChains,
    ] as Chain[];
    const needsDerivation = derivableChains.some(
      (chain) => !registeredChains.has(chain)
    );
    if (needsDerivation) {
      after(() => {
        ensureWalletDerivedOnDepositChains(wallet.id).catch((err) => {
          console.warn(
            `[wallet] Background chain derivation failed for wallet ${wallet.id}`,
            err
          );
        });
      });
    }
  }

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

  const plainByChain = new Map<Chain, bigint | null>();
  if (reconciliation.settlementChain) {
    plainByChain.set(reconciliation.settlementChain, reconciliation.arcPlain);
  }
  for (const position of reconciliation.otherChainPlain) {
    plainByChain.set(position.chain, position.balance);
  }
  const unifiedByChain = new Map(reconciliation.unifiedByChain.map((c) => [c.chain, c]));
  const unifiedReadable = reconciliation.unifiedConfirmed !== null;
  // Gateway-backed asset chains plus plain-only chains (Monad mainnet: plain
  // onchain USDC + bank offramp, no Unified Balance participation).
  const unifiedAssetChains = new Set<string>(networkProfile.assetChains);
  const assetChainList = [
    ...networkProfile.assetChains,
    ...networkProfile.plainAssetChains,
  ] as Chain[];
  const assetRows = assetChainList.map((chain) => ({
    chain,
    label: networkProfile.chainLabels[chain] ?? chain,
    logo: chainLogo(chain),
    plain: plainByChain.has(chain) ? plainByChain.get(chain) ?? null : null,
    unified:
      unifiedReadable && unifiedAssetChains.has(chain)
        ? unifiedByChain.get(chain) ?? { chain, confirmed: 0n, pending: 0n }
        : null,
  }));

  // Bank offramp (Paj) is MAINNET ONLY and only for the wired chains. On
  // testnet (or when Paj isn't configured) the action is omitted entirely.
  const pajOfframpEnabled =
    wallet !== null && getPajUnavailableReason(wallet.chain) === null;

  return (
    <div className="mx-auto w-full max-w-[1000px] pb-16 pt-2 sm:pt-4">
      {/* Identity header */}
      <header className="flex flex-wrap items-center justify-between gap-5">
        <div className="flex min-w-0 items-center gap-5">
          <div
            aria-hidden="true"
            className="h-14 w-14 shrink-0 rounded-full"
            style={{
              background:
                "radial-gradient(circle at 35% 30%, #F5EAF6 0%, #DCC4E6 45%, #B18BC7 100%)",
            }}
          />
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <h1 className="text-[26px] font-medium leading-none tracking-[-0.02em] text-[#0B1E3F] sm:text-[30px]">
              {wallet ? truncateAddress(wallet.arcAddress) : "Wallet"}
            </h1>
            {wallet ? (
              <>
                <CopyAddressButton address={wallet.arcAddress} />
                
              </>
            ) : null}
          </div>
        </div>
      </header>

      {/* Tabs */}
      <nav
        aria-label="Wallet sections"
        className="mt-12 flex items-center gap-8 border-b border-[#E5E9F2]"
      >
        <span
          aria-current="page"
          className="-mb-px border-b-2 border-[#2A5CE6] pb-3 text-sm font-medium text-[#2A5CE6]"
        >
          Overview
        </span>
        <Link
          href="/wallet/transfers"
          className="-mb-px border-b-2 border-transparent pb-3 text-sm text-[#7C8CA6] transition-colors hover:text-[#0B1E3F]"
        >
          Transfers
        </Link>
      </nav>

      <div className="mt-12 space-y-14">
        {wallet ? (
          <>
            <section>
              <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
                <h2 className="text-lg font-medium tracking-[-0.01em] text-[#0B1E3F]">
                  Balances
                </h2>
                <div className="flex flex-wrap items-center gap-2">
                  <DepositButton address={wallet.arcAddress} />
                  <Link
                    href="/wallet/unified-balance/deposit"
                    className="btn-3d btn-3d--sm btn-3d--secondary"
                    style={secondaryBtnStyle}
                  >
                    Fund Unified Balance
                  </Link>
                  <WithdrawUnifiedButton
                    buckets={bucketBalances}
                    confirmed={ubConfirmed ?? "0"}
                  />
                  <Link
                    href="/wallet/transfer"
                    className="btn-3d btn-3d--sm"
                    style={sendBtnStyle}
                  >
                    Send
                  </Link>
                </div>
              </div>

              <div className="rounded-2xl border border-[#E5E9F2] bg-white">
                

                <div className="grid gap-x-12 gap-y-10 px-6 py-8 sm:grid-cols-2 sm:px-9 sm:py-10">
                  <BalanceStat
                    label="Ledger total (buckets)"
                    value={formatUsdc3(ledgerTotal)}
                  />
                  <BalanceStat
                    label="Onchain USDC (Arc)"
                    value={onchainUsdc !== null ? formatUsdc3(onchainUsdc) : "—"}
                  />
                  <BalanceStat
                    label="Unified Balance"
                    value={ubConfirmed !== null ? formatUsdc3(ubConfirmed) : "—"}
                    tooltip={
                      <>
                        USDC deposited into Circle Gateway. This is what funds
                        cross-chain sends (Ethereum, Base, Arbitrum, Avalanche,
                        Optimism, Polygon and other supported chains). Plain
                        onchain USDC is not spendable cross-chain until you
                        fund Unified Balance. 
                      </>
                    }
                    note={
                      ubPending !== null &&
                      ubPending !== "0" &&
                      ubPending !== "0.000000"
                        ? `+ ${formatUsdc3(ubPending)} pending`
                        : undefined
                    }
                  />
                  <BalanceStat
                    label="Total controlled"
                    value={
                      totalControlled !== null
                        ? formatUsdc3(totalControlled)
                        : "—"
                    }
                    tooltip={
                      <>
                        Arc plain + Unified Balance + plain USDC on every other
                        connected chain. This is the total the reconciliation
                        job verifies your buckets against.
                      </>
                    }
                  />
                </div>
              </div>

              {hasDrift && (
                <div
                  className={`mt-5 rounded-2xl border px-6 py-4 text-[13px] leading-relaxed ${
                    fundsMissing || readIncomplete
                      ? "border-amber-200 bg-amber-50 text-amber-800"
                      : "border-[#E5E9F2] bg-white text-[#3E4A6B]"
                  }`}
                >
                  {readIncomplete ? (
                    <>
                      We couldn&apos;t verify every balance right now
                      {reconciliation.errors.length
                        ? ` (${reconciliation.errors.length} read error${reconciliation.errors.length === 1 ? "" : "s"})`
                        : ""}
                      . Your buckets are unchanged; the reconciliation job will
                      retry automatically.
                    </>
                  ) : fundsMissing ? (
                    <>
                      Your buckets are ahead of Arc by{" "}
                      <strong>
                        {formatUsdc3(driftUsdc!.replace(/^-/, ""))} USDC
                      </strong>
                      , and that amount isn&apos;t in Unified Balance or on any
                      connected chain. Our team has been notified - please
                      don&apos;t move more funds until this is resolved.
                    </>
                  ) : fundsOutsideSettlement ? (
                    <>
                      Your buckets differ from Arc by{" "}
                      <strong>
                        {formatUsdc3(driftUsdc!.replace(/^-/, ""))} USDC
                      </strong>
                      . The money is safely in{" "}
                      {reconciliation.unifiedConfirmed !== null &&
                      reconciliation.unifiedConfirmed > 0n
                        ? "Unified Balance / another connected chain"
                        : "another connected chain"}
                      ; the reconciliation job will align the buckets
                      automatically within a few minutes. Total controlled:{" "}
                      <strong>
                        {totalControlled !== null
                          ? formatUsdc3(totalControlled)
                          : "—"}{" "}
                        USDC
                      </strong>
                      .
                    </>
                  ) : (
                    <>
                      Arc holds{" "}
                      <strong>
                        {formatUsdc3(driftUsdc!.replace(/^-/, ""))} USDC
                      </strong>{" "}
                      more than your buckets. The reconciliation job is booking
                      the difference now.
                    </>
                  )}
                </div>
              )}
            </section>

            <section>
              <div className="mb-5">
                <h2 className="text-lg font-medium tracking-[-0.01em] text-[#0B1E3F]">
                  Assets
                </h2>
                <p className="mt-1 text-xs text-[#7C8CA6]">
                  USDC across networks. The same address receives on every chain.
                </p>
              </div>

              <div className="overflow-hidden rounded-2xl border border-[#E5E9F2] bg-white">
                <div className="hidden grid-cols-[minmax(0,1fr)_140px_160px_176px] items-center gap-4 border-b border-[#F2F4F8] px-9 py-3.5 text-[11px] text-[#7C8CA6] md:grid">
                  <span>Asset</span>
                  <span className="text-right">Onchain</span>
                  <span className="text-right">Unified balance</span>
                  <span className="sr-only">Actions</span>
                </div>
                <div className="divide-y divide-[#F2F4F8]">
                  {assetRows.map((asset) => {
                    const unifiedPending = asset.unified?.pending ?? 0n;
                    const canOfframp =
                      pajOfframpEnabled && isPajOfframpWalletChain(asset.chain);
                    const offrampBalance =
                      asset.plain !== null ? toDecimalString(asset.plain) : "0";
                    return (
                      <div
                        key={asset.chain}
                        className="scrollbar-hide flex flex-nowrap items-center gap-x-4 overflow-x-auto px-6 py-6 sm:px-9 sm:py-5 md:grid md:grid-cols-[minmax(0,1fr)_140px_160px_176px] md:items-center md:gap-x-4"
                      >
                        <div className="flex shrink-0 items-center gap-3 md:min-w-0">
                          {asset.logo ? (
                            <Image
                              src={asset.logo.src}
                              alt=""
                              width={28}
                              height={28}
                              unoptimized
                              className="h-7 w-7 shrink-0 rounded-full object-contain"
                            />
                          ) : (
                            <span
                              aria-hidden="true"
                              className="h-7 w-7 shrink-0 rounded-full bg-[#F2F4F8]"
                            />
                          )}
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-[#0B1E3F]">USDC</p>
                            <p className="mt-0.5 text-[11px] text-[#7C8CA6]">
                              {asset.label}
                            </p>
                          </div>
                        </div>

                        <div className="shrink-0 text-right">
                          <span className="block text-[11px] text-[#7C8CA6] md:hidden">
                            Onchain
                          </span>
                          <span className="text-sm font-medium text-[#0B1E3F] tabular-nums">
                            {asset.plain !== null
                              ? formatUsdc3(toDecimalString(asset.plain))
                              : "—"}
                          </span>
                        </div>

                        <div className="shrink-0 text-right">
                          <span className="block text-[11px] text-[#7C8CA6] md:hidden">
                            Unified balance
                          </span>
                          <span className="text-sm font-medium text-[#0B1E3F] tabular-nums">
                            {asset.unified !== null
                              ? formatUsdc3(toDecimalString(asset.unified.confirmed))
                              : "—"}
                          </span>
                          {unifiedPending > 0n ? (
                            <span className="block text-[11px] text-[#7C8CA6]">
                              + {formatUsdc3(toDecimalString(unifiedPending))} pending
                            </span>
                          ) : null}
                        </div>

                        <div className="flex shrink-0 items-center justify-end gap-1.5">
                          <AssetReceiveButton
                            address={wallet.arcAddress}
                            chain={asset.chain}
                          />
                          {canOfframp ? (
                            <AssetOfframpAction
                              chain={asset.chain}
                              chainLabel={asset.label}
                              balance={offrampBalance}
                            />
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>
          </>
        ) : (
          <section>
            <div className="rounded-2xl border border-[#E5E9F2] bg-white px-6 py-24 text-center">
              <p className="text-[13px] text-[#7C8CA6]">
                No wallet has been provisioned for this organization yet.
              </p>
              <p className="mt-1 text-[13px] text-[#7C8CA6]">
                Create one to start sending and receiving USDC.
              </p>
              <CreateWalletButton className="mt-5" />
            </div>
          </section>
        )}

        <section>
          <div className="mb-5 flex items-center justify-between gap-4">
            <h2 className="text-lg font-medium tracking-[-0.01em] text-[#0B1E3F]">
              Buckets
            </h2>
          </div>

          <div className="overflow-hidden rounded-2xl border border-[#E5E9F2] bg-white">
            {bucketBalances.length === 0 ? (
              <div className="px-6 py-24 text-center">
                <p className="text-[13px] text-[#7C8CA6]">No buckets yet.</p>
              </div>
            ) : (
              <>
                <div className="hidden grid-cols-[minmax(0,1fr)_150px_160px] items-center gap-4 border-b border-[#F2F4F8] px-9 py-3.5 text-[11px] text-[#7C8CA6] md:grid">
                  <span>Bucket</span>
                  <span>Type</span>
                  <span className="text-right">Balance</span>
                </div>
                <div className="divide-y divide-[#F2F4F8]">
                  {bucketBalances.map((b) => (
                    <Link
                      key={b.id}
                      href={`/buckets/${b.id}`}
                      className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-6 py-5 transition-colors hover:bg-[#F7F8FB] sm:px-9 md:grid md:grid-cols-[minmax(0,1fr)_150px_160px] md:items-center"
                    >
                      <div className="min-w-0">
                        <span className="text-sm font-medium text-[#0B1E3F]">
                          {b.name}
                        </span>
                        <span className="mt-1 block text-[11px] text-[#7C8CA6] md:hidden">
                          {b.type}
                        </span>
                      </div>
                      <div className="hidden md:block">
                        <StatusPill value={b.type} />
                      </div>
                      <span className="text-sm font-medium text-[#0B1E3F] tabular-nums md:text-right">
                        {formatMoney(b.balance)}
                      </span>
                    </Link>
                  ))}
                </div>
              </>
            )}
          </div>
        </section>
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
