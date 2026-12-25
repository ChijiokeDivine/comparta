import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { formatUsdc, percent } from "@/lib/admin/format";
import { getPublicStats } from "@/lib/stats/publicStats";
import {
  BreakdownList,
  MoneyFlowChart,
  SignupChart,
} from "./_components/charts";

export const metadata: Metadata = {
  title: "Statistics",
  description: "Public platform and on-chain statistics for Comparta.",
  alternates: { canonical: "/stats" },
};

export const dynamic = "force-dynamic";

function humanize(value: string): string {
  return value
    .toLowerCase()
    .replace(/_/g, " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

export default async function StatsPage() {
  const stats = await getPublicStats();

  const updatedAt = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "UTC",
  }).format(stats.updatedAt);

  const verificationRate =
    stats.counts.users > 0
      ? percent(stats.counts.verifiedUsers, stats.counts.users)
      : 0;

  const moneyStats = [
    {
      label: "Total held on Comparta",
      value: `$${formatUsdc(stats.totals.held)}`,
      note: "Net ledger balance across every organization",
      accent: true,
    },
    {
      label: "Total sent by users",
      value: `$${formatUsdc(stats.totals.sent)}`,
      note: "Confirmed on-chain outflows",
    },
    {
      label: "Total received by users",
      value: `$${formatUsdc(stats.totals.received)}`,
      note: "Confirmed on-chain inflows",
    },
    {
      label: "Total offramped",
      value: `$${formatUsdc(stats.totals.offramped)}`,
      note: "Completed bank offramps",
    },
  ];

  const platformStats = [
    {
      label: "Users",
      value: stats.counts.users.toLocaleString("en-US"),
      note: `${stats.counts.verifiedUsers.toLocaleString("en-US")} email-verified`,
    },
    {
      label: "Organizations",
      value: stats.counts.organizations.toLocaleString("en-US"),
      note: `${stats.counts.activeOrganizations.toLocaleString("en-US")} with money movement`,
    },
    {
      label: "Wallets",
      value: stats.counts.wallets.toLocaleString("en-US"),
      note: "Provisioned Circle wallets",
    },
    {
      label: "Verification rate",
      value: `${verificationRate}%`,
      note: `${stats.counts.verifiedUsers.toLocaleString("en-US")}/${stats.counts.users.toLocaleString("en-US")} users verified`,
    },
  ];

  return (
    <div className="min-h-screen bg-[#F7F8FB] text-[#0B1E3F]">
      <header className="border-b border-[#E5E9F2] bg-white">
        <div className="mx-auto flex h-16 max-w-[1000px] items-center justify-between px-5 sm:px-8">
          <Link href="/" aria-label="Comparta home">
            <Image
              src="/logo.png"
              alt="Comparta"
              width={110}
              height={37}
              priority
              className="h-7 w-auto"
            />
          </Link>
          <Link
            href="/login"
            className="rounded-[4px] border border-[#E5E9F2] bg-white px-3.5 py-2 text-xs font-medium text-[#3E4A6B] transition-colors hover:border-[#D0D5E0] hover:text-[#0B1E3F]"
          >
            Sign in
          </Link>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1000px] px-5 pb-20 pt-14 sm:px-8 sm:pt-20">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#2A5CE6]">
            Public statistics
          </p>
          <h1 className="mt-4 text-[34px] font-medium leading-[1.05] tracking-[-0.03em] text-[#0B1E3F] sm:text-[42px]">
            Comparta in numbers
          </h1>
          <p className="mt-5 max-w-md text-sm leading-relaxed text-[#7C8CA6]">
            Platform balances, confirmed on-chain flows, and growth.
          </p>
          <p className="mt-2 text-[11px] text-[#7C8CA6]">
            Updated {updatedAt} UTC
          </p>
        </div>

        <div className="mt-12 space-y-16 sm:mt-16 sm:space-y-20">
          <section aria-label="Money">
            <div className="grid grid-cols-1 gap-px overflow-hidden rounded-[4px] border border-[#E5E9F2] bg-[#E5E9F2] sm:grid-cols-2 lg:grid-cols-4">
              {moneyStats.map((stat) => (
                <div
                  key={stat.label}
                  className="bg-white px-7 py-8 sm:px-8 sm:py-9"
                >
                  <p className="text-xs text-[#7C8CA6]">{stat.label}</p>
                  <p
                    className={`mt-5 text-[30px] font-medium leading-none tracking-[-0.03em] tabular-nums ${
                      stat.accent ? "text-[#2A5CE6]" : "text-[#0B1E3F]"
                    }`}
                  >
                    {stat.value}
                  </p>
                  <p className="mt-3 text-[11px] text-[#7C8CA6]">{stat.note}</p>
                </div>
              ))}
            </div>
          </section>

          <section aria-label="Money flow">
            <div className="mb-6">
              <h2 className="text-lg font-medium tracking-[-0.01em] text-[#0B1E3F]">
                Money flow
              </h2>
              <p className="mt-1 text-xs text-[#7C8CA6]">
                Last 12 months · confirmed on-chain flows and completed offramps
              </p>
            </div>
            <div className="rounded-[4px] border border-[#E5E9F2] bg-white px-6 pb-6 pt-7 sm:px-9 sm:pb-8">
              <MoneyFlowChart data={stats.monthly} />
            </div>
          </section>

          <section aria-label="Platform">
            <div className="grid grid-cols-1 gap-px overflow-hidden rounded-[4px] border border-[#E5E9F2] bg-[#E5E9F2] sm:grid-cols-2 lg:grid-cols-4">
              {platformStats.map((stat) => (
                <div
                  key={stat.label}
                  className="bg-white px-7 py-8 sm:px-8 sm:py-9"
                >
                  <p className="text-xs text-[#7C8CA6]">{stat.label}</p>
                  <p className="mt-5 text-[30px] font-medium leading-none tracking-[-0.03em] text-[#0B1E3F] tabular-nums">
                    {stat.value}
                  </p>
                  <p className="mt-3 text-[11px] text-[#7C8CA6]">{stat.note}</p>
                </div>
              ))}
            </div>
          </section>

          <section aria-label="New users">
            <div className="mb-6">
              <h2 className="text-lg font-medium tracking-[-0.01em] text-[#0B1E3F]">
                New users
              </h2>
              <p className="mt-1 text-xs text-[#7C8CA6]">
                Signups per month, last 12 months
              </p>
            </div>
            <div className="rounded-[4px] border border-[#E5E9F2] bg-white px-6 pb-6 pt-7 sm:px-9 sm:pb-8">
              <SignupChart data={stats.signups} />
            </div>
          </section>

          <section aria-label="Breakdowns">
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <div className="rounded-[4px] border border-[#E5E9F2] bg-white p-7 sm:p-8">
                <h2 className="text-sm font-medium text-[#0B1E3F]">
                  KYB distribution
                </h2>
                <p className="mt-1 text-xs text-[#7C8CA6]">
                  Organizations by verification state
                </p>
                <div className="mt-6">
                  <BreakdownList
                    items={stats.kyb.map((item) => ({
                      label: humanize(item.status),
                      value: item.count,
                    }))}
                  />
                </div>
              </div>

              <div className="rounded-[4px] border border-[#E5E9F2] bg-white p-7 sm:p-8">
                <h2 className="text-sm font-medium text-[#0B1E3F]">
                  Account types
                </h2>
                <p className="mt-1 text-xs text-[#7C8CA6]">
                  Who is signing up
                </p>
                <div className="mt-6">
                  <BreakdownList
                    items={stats.accountTypes.map((item) => ({
                      label: humanize(item.type),
                      value: item.count,
                    }))}
                  />
                </div>
              </div>
            </div>
          </section>

          {stats.contract ? (
            <section aria-label="Contract">
              <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-lg font-medium tracking-[-0.01em] text-[#0B1E3F]">
                  Contract
                </h2>
                <span className="inline-flex items-center gap-2 rounded-[4px] border border-[#E5E9F2] bg-white px-3 py-1.5 text-[11px] text-[#3E4A6B]">
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 rounded-full bg-[#2A5CE6]"
                  />
                  {stats.contract.networkLabel}
                </span>
              </div>

              <div className="rounded-[4px] border border-[#E5E9F2] bg-white px-6 py-6 sm:px-9">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#0B1E3F]">
                      {stats.contract.name}
                    </p>
                    <p className="mt-1 break-all text-[11px] text-[#7C8CA6]">
                      {stats.contract.address}
                    </p>
                  </div>
                  <a
                    href={stats.contract.explorerUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-[#2A5CE6] transition-colors hover:text-[#1A3FA8]"
                  >
                    Explorer
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                </div>
              </div>

              <p className="mt-4 text-[11px] text-[#7C8CA6]">
                Deployment can be verified on the Arc explorer.
              </p>
            </section>
          ) : null}
        </div>
      </main>

      <footer className="border-t border-[#E5E9F2] bg-white">
        <div className="mx-auto flex max-w-[1000px] flex-col gap-2 px-5 py-7 text-[11px] text-[#7C8CA6] sm:flex-row sm:items-center sm:justify-between sm:px-8">
          <span>© {new Date().getFullYear()} Comparta</span>
          <div className="flex items-center gap-6">
            <Link href="/terms" className="transition-colors hover:text-[#0B1E3F]">
              Terms
            </Link>
            <Link href="/" className="transition-colors hover:text-[#0B1E3F]">
              comparta.xyz
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
