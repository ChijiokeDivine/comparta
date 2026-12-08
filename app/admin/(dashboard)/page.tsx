// app/admin/(dashboard)/page.tsx

import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, ArrowDownLeft, Users, Building2, Wallet, Landmark } from "lucide-react";
import { getPlatformOverview } from "@/lib/admin/queries";
import {
  formatCompactUsdc,
  formatDateTime,
  formatUsdc,
  percent,
} from "@/lib/admin/format";
import {
  Badge,
  Card,
  EmptyState,
  FlowChart,
  MiniBarChart,
  ProgressBar,
  SectionHeader,
  StatCard,
  Tooltip,
} from "./_components/ui";

export const metadata: Metadata = { title: "Overview" };

function kybTone(status: string) {
  if (status === "APPROVED") return "success";
  if (status === "REJECTED") return "danger";
  return "warn";
}

export default async function AdminOverviewPage() {
  const data = await getPlatformOverview();
  const { counts, totals } = data;
  const kybTotal = data.kyb.reduce((sum, k) => sum + k.count, 0);
  const typeTotal = data.accountTypes.reduce((sum, t) => sum + t.count, 0);
  const verificationRate = counts.users > 0 ? percent(counts.verifiedUsers, counts.users) : 0;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Total held on Comparta"
          value={`$${formatUsdc(totals.held)}`}
          sub="Net ledger balance across every organization"
          tooltip="Sum of all ledger credits minus debits (liquid USDC held in custody). Internal bucket moves net to zero."
          accent
        />
        <StatCard
          label="Total sent by users"
          value={`$${formatUsdc(totals.sent)}`}
          sub="Confirmed on-chain outflows"
          tooltip="Confirmed OUT on-chain transactions: transfers, payroll, DCA and offramp funding."
        />
        <StatCard
          label="Total received by users"
          value={`$${formatUsdc(totals.received)}`}
          sub="Confirmed on-chain inflows"
          tooltip="Confirmed IN on-chain transactions across every organization wallet."
        />
        <StatCard
          label="Total offramped"
          value={`$${formatUsdc(totals.offramped)}`}
          sub="Completed bank offramps"
          tooltip="Completed PAJ OFFRAMP orders, summed in USDC token amount."
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Users" value={counts.users.toLocaleString()} sub={`${counts.verifiedUsers} email-verified`} tooltip="Every User row on the platform." />
        <StatCard label="Organizations" value={counts.orgs.toLocaleString()} sub={`${counts.activeOrgs} with money movement`} tooltip="Every tenant. Active means at least one confirmed on-chain send or receive." />
        <StatCard label="Wallets" value={counts.wallets.toLocaleString()} sub="Provisioned Circle wallets" tooltip="Circle developer-controlled wallets provisioned for organizations." />
        <StatCard label="Verification rate" value={`${verificationRate}%`} sub={`${counts.verifiedUsers}/${counts.users} users verified`} tooltip="Share of users whose email is verified." />
      </div>

      <Card className="p-4">
        <SectionHeader
          title="Money flow — last 12 months"
          description="Confirmed on-chain sent and received, plus completed offramps"
          action={
            <div className="flex items-center gap-3 text-[11px] text-neutral-500">
              <span className="inline-flex items-center gap-1">
                <ArrowUpRight size={13} /> Sent
              </span>
              <span className="inline-flex items-center gap-1">
                <ArrowDownLeft size={13} /> Received
              </span>
              <span className="inline-flex items-center gap-1">
                <Landmark size={13} /> Offramped
              </span>
            </div>
          }
        />
        <div className="mt-4">
          <FlowChart data={data.monthly} />
        </div>
        <div className="mt-3 grid grid-cols-3 gap-3 border-t border-neutral-100 pt-3 text-center">
          <div>
            <p className="text-[10px] uppercase tracking-wide text-neutral-500">Sent</p>
            <p className="text-sm font-semibold text-neutral-900">${formatCompactUsdc(totals.sent)}</p>
          </div>
          <div>
            <p className="text-[10px] uppercase tracking-wide text-neutral-500">Received</p>
            <p className="text-sm font-semibold text-neutral-900">${formatCompactUsdc(totals.received)}</p>
          </div>
          <div>
            <p className="text-[10px] uppercase tracking-wide text-neutral-500">Offramped</p>
            <p className="text-sm font-semibold text-neutral-900">${formatCompactUsdc(totals.offramped)}</p>
          </div>
        </div>
      </Card>

      <Card className="p-4">
        <SectionHeader title="New users per month" description="Signup trend over the last 12 months" />
        <div className="mt-4">
          <MiniBarChart data={data.signups} />
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="p-4">
          <SectionHeader title="KYB distribution" description="Organizations by verification state" />
          <div className="mt-4 space-y-3">
            {data.kyb.map((item) => (
              <ProgressBar
                key={item.status}
                label={item.status}
                value={item.count}
                total={kybTotal}
                caption={`${item.count} · ${percent(item.count, kybTotal)}%`}
              />
            ))}
            {data.kyb.length === 0 && <EmptyState message="No organizations yet." />}
          </div>
        </Card>

        <Card className="p-4">
          <SectionHeader title="Account types" description="Who is signing up" />
          <div className="mt-4 space-y-3">
            {data.accountTypes.map((item) => (
              <ProgressBar
                key={item.type}
                label={item.type}
                value={item.count}
                total={typeTotal}
                caption={`${item.count} · ${percent(item.count, typeTotal)}%`}
              />
            ))}
            {data.accountTypes.length === 0 && <EmptyState message="No account types yet." />}
          </div>
        </Card>

        <Card className="p-4">
          <SectionHeader title="Engagement" description="Users interacting with the platform" />
          <div className="mt-4 space-y-4">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-[0.35rem] bg-neutral-100 text-neutral-700">
                <Users size={16} />
              </span>
              <div>
                <p className="text-sm font-semibold text-neutral-900">{counts.verifiedUsers}</p>
                <p className="text-[11px] text-neutral-500">Verified users</p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-[0.35rem] bg-neutral-100 text-neutral-700">
                <Building2 size={16} />
              </span>
              <div>
                <p className="text-sm font-semibold text-neutral-900">{counts.activeOrgs}</p>
                <p className="text-[11px] text-neutral-500">Organizations that moved money</p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-[0.35rem] bg-neutral-100 text-neutral-700">
                <Wallet size={16} />
              </span>
              <div>
                <p className="text-sm font-semibold text-neutral-900">{counts.wallets}</p>
                <p className="text-[11px] text-neutral-500">Wallets provisioned</p>
              </div>
            </div>
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="p-4">
          <SectionHeader
            title="Top organizations"
            description="Ranked by confirmed money moved"
            action={
              <Link href="/admin/money" className="text-[11px] font-medium text-[#2A5CE6] hover:underline">
                View money →
              </Link>
            }
          />
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[10px] uppercase tracking-wide text-neutral-500">
                <tr>
                  <th className="py-2 font-semibold">Organization</th>
                  <th className="py-2 text-right font-semibold">Held</th>
                  <th className="py-2 text-right font-semibold">Sent</th>
                  <th className="py-2 text-right font-semibold">Received</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {data.topOrgs.map((org) => (
                  <tr key={org.id}>
                    <td className="py-2.5">
                      <p className="font-medium text-neutral-900">{org.legalName}</p>
                      <div className="mt-0.5 flex items-center gap-1">
                        <Badge tone={kybTone(org.kybStatus)}>{org.kybStatus}</Badge>
                        {org.username && <span className="text-[10px] text-neutral-400">@{org.username}</span>}
                      </div>
                    </td>
                    <td className="py-2.5 text-right font-medium">${formatUsdc(org.money.held)}</td>
                    <td className="py-2.5 text-right text-neutral-600">${formatUsdc(org.money.sent)}</td>
                    <td className="py-2.5 text-right text-neutral-600">${formatUsdc(org.money.received)}</td>
                  </tr>
                ))}
                {data.topOrgs.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-neutral-500">
                      No organizations yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>

        <Card className="p-4">
          <SectionHeader title="Recent signups" description="Newest users on the platform" />
          <div className="mt-3 space-y-2">
            {data.recentUsers.map((user) => (
              <Link
                key={user.id}
                href={`/admin/users/${user.id}`}
                className="flex items-center justify-between gap-3 rounded-[0.35rem] border border-transparent px-2 py-2 transition hover:border-neutral-200 hover:bg-neutral-50"
              >
                <div className="min-w-0">
                  <p className="truncate text-xs font-medium text-neutral-900">{user.name ?? "Unnamed"}</p>
                  <p className="truncate text-[11px] text-neutral-500">{user.email}</p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-[11px] text-neutral-500">{formatDateTime(user.createdAt)}</p>
                  <p className="text-[10px] text-neutral-400">{user.orgName}</p>
                </div>
              </Link>
            ))}
            {data.recentUsers.length === 0 && <EmptyState message="No users yet." />}
          </div>
        </Card>
      </div>

      <Card className="p-4">
        <SectionHeader title="Recent on-chain activity" description="Latest transactions across all organizations" />
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead className="text-[10px] uppercase tracking-wide text-neutral-500">
              <tr>
                <th className="py-2 font-semibold">Organization</th>
                <th className="py-2 font-semibold">Direction</th>
                <th className="py-2 text-right font-semibold">Amount</th>
                <th className="py-2 font-semibold">Counterparty</th>
                <th className="py-2 font-semibold">Status</th>
                <th className="py-2 font-semibold">When</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {data.recentTx.map((tx) => (
                <tr key={tx.id}>
                  <td className="py-2.5 font-medium text-neutral-800">{tx.orgName}</td>
                  <td className="py-2.5">
                    <Badge tone={tx.direction === "IN" ? "success" : "neutral"}>{tx.direction}</Badge>
                  </td>
                  <td className="py-2.5 text-right font-medium">${formatUsdc(tx.amount)}</td>
                  <td className="py-2.5 font-mono text-[10px] text-neutral-500">
                    <Tooltip label={tx.counterpartyAddress}>
                      {`${tx.counterpartyAddress.slice(0, 8)}…${tx.counterpartyAddress.slice(-6)}`}
                    </Tooltip>
                  </td>
                  <td className="py-2.5">
                    <Badge tone={tx.status === "CONFIRMED" ? "success" : tx.status === "FAILED" ? "danger" : "warn"}>
                      {tx.status}
                    </Badge>
                  </td>
                  <td className="py-2.5 text-neutral-500">{formatDateTime(tx.createdAt)}</td>
                </tr>
              ))}
              {data.recentTx.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-neutral-500">
                    No transactions yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
