// app/admin/(dashboard)/money/page.tsx

import type { Metadata } from "next";
import { getPlatformOverview, listAdminUsers } from "@/lib/admin/queries";
import { formatUsdc } from "@/lib/admin/format";
import UsersTable from "../_components/UsersTable";
import {
  Badge,
  Card,
  FlowChart,
  SectionHeader,
  StatCard,
} from "../_components/ui";

export const metadata: Metadata = { title: "Money" };

export default async function AdminMoneyPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const { q } = await searchParams;
  const [overview, users] = await Promise.all([getPlatformOverview(), listAdminUsers(q)]);
  const { totals } = overview;

  const outTotal = totals.sent + totals.offramped;
  const inTotal = totals.received;
  const netFlow = inTotal - outTotal;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Money held on Comparta"
          value={`$${formatUsdc(totals.held)}`}
          sub="Net liquid ledger balance"
          accent
          tooltip="Credits minus debits across every ledger account. Internal bucket moves cancel out."
        />
        <StatCard
          label="Sent by users"
          value={`$${formatUsdc(totals.sent)}`}
          sub="Confirmed on-chain outflows"
          tooltip="Transfers, payroll, DCA and offramp funding that confirmed on-chain."
        />
        <StatCard
          label="Received by users"
          value={`$${formatUsdc(totals.received)}`}
          sub="Confirmed on-chain inflows"
        />
        <StatCard
          label="Offramped by users"
          value={`$${formatUsdc(totals.offramped)}`}
          sub="Completed bank offramps"
          tooltip="Completed PAJ OFFRAMP orders in USDC token amount."
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="p-4 lg:col-span-2">
          <SectionHeader title="Monthly flow" description="Sent, received and offramped over the last 12 months" />
          <div className="mt-4">
            <FlowChart data={overview.monthly} />
          </div>
        </Card>
        <Card className="p-4">
          <SectionHeader title="Flow balance" description="All-time confirmed movement" />
          <div className="mt-4 space-y-4">
            <div>
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-neutral-700">Inflow</span>
                <span className="font-semibold text-neutral-900">${formatUsdc(inTotal)}</span>
              </div>
            </div>
            <div>
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-neutral-700">Outflow (sent + offramped)</span>
                <span className="font-semibold text-neutral-900">${formatUsdc(outTotal)}</span>
              </div>
            </div>
            <div className="border-t border-neutral-100 pt-3">
              <p className="text-[11px] uppercase tracking-wide text-neutral-500">Net flow</p>
              <p className={`text-xl font-semibold ${netFlow >= 0 ? "text-emerald-600" : "text-red-600"}`}>
                {netFlow >= 0 ? "+" : "−"}${formatUsdc(Math.abs(netFlow))}
              </p>
            </div>
            <div className="rounded-[0.35rem] bg-neutral-50 p-3 text-[11px] text-neutral-500">
              Inflow minus outflow. Held balance also reflects internal allocations and yield
              movements, so it is not expected to equal net flow.
            </div>
          </div>
        </Card>
      </div>

      <Card className="p-4">
        <SectionHeader title="Organizations" description="Money held, sent, received and offramped per organization" />
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead className="text-[10px] uppercase tracking-wide text-neutral-500">
              <tr>
                <th className="py-2 font-semibold">Organization</th>
                <th className="py-2 font-semibold">KYB</th>
                <th className="py-2 text-right font-semibold">Held</th>
                <th className="py-2 text-right font-semibold">Sent</th>
                <th className="py-2 text-right font-semibold">Received</th>
                <th className="py-2 text-right font-semibold">Offramped</th>
                <th className="py-2 text-right font-semibold">Net</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {overview.topOrgs.map((org) => {
                const net = org.money.received - org.money.sent - org.money.offramped;
                return (
                  <tr key={org.id}>
                    <td className="py-2.5">
                      <p className="font-medium text-neutral-900">{org.legalName}</p>
                      {org.username && <p className="text-[10px] text-neutral-400">@{org.username}</p>}
                    </td>
                    <td className="py-2.5">
                      <Badge tone={org.kybStatus === "APPROVED" ? "success" : org.kybStatus === "REJECTED" ? "danger" : "warn"}>
                        {org.kybStatus}
                      </Badge>
                    </td>
                    <td className="py-2.5 text-right font-medium">${formatUsdc(org.money.held)}</td>
                    <td className="py-2.5 text-right text-neutral-600">${formatUsdc(org.money.sent)}</td>
                    <td className="py-2.5 text-right text-neutral-600">${formatUsdc(org.money.received)}</td>
                    <td className="py-2.5 text-right text-neutral-600">${formatUsdc(org.money.offramped)}</td>
                    <td className={`py-2.5 text-right font-medium ${net >= 0 ? "text-emerald-600" : "text-red-600"}`}>
                      {net >= 0 ? "+" : "−"}${formatUsdc(Math.abs(net))}
                    </td>
                  </tr>
                );
              })}
              {overview.topOrgs.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-neutral-500">
                    No organizations yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <UsersTable rows={users} />
    </div>
  );
}
