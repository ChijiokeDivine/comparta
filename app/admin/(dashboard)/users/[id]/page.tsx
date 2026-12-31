// app/admin/(dashboard)/users/[id]/page.tsx

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getAdminUserDetail } from "@/lib/admin/queries";
import { formatDateTime, formatUsdc, initials, percent } from "@/lib/admin/format";
import UserEditForm from "../../_components/UserEditForm";
import {
  Badge,
  Card,
  EmptyState,
  FlowChart,
  ProgressBar,
  SectionHeader,
  StatCard,
  Tooltip,
} from "../../_components/ui";

export const metadata: Metadata = { title: "User detail" };

function kybTone(status: string) {
  if (status === "APPROVED") return "success";
  if (status === "REJECTED") return "danger";
  return "warn";
}

export default async function AdminUserDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const data = await getAdminUserDetail(id);
  if (!data) notFound();

  const { user, org, money, buckets, counts } = data;
  const bucketTotal = buckets.reduce((sum, b) => sum + Math.max(0, b.balance), 0);
  const usage = [
    { label: "Invoices", value: counts.invoices },
    { label: "Payment links", value: counts.paymentLinks },
    { label: "Payroll runs", value: counts.payrollRuns },
    { label: "Recurring transfers", value: counts.recurringTransfers },
    { label: "Contacts", value: counts.contacts },
    { label: "Ramp orders", value: counts.pajOrders },
    { label: "Savings rules", value: counts.savingsRules },
    { label: "Allocation rules", value: counts.allocationRules },
  ];

  return (
    <div className="space-y-5">
      <Link href="/admin/users" className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-500 hover:text-neutral-900">
        <ArrowLeft size={14} /> Back to users
      </Link>

      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            {user.image ? (
              <img
                src={user.image}
                alt=""
                referrerPolicy="no-referrer"
                className="h-12 w-12 shrink-0 rounded-[0.35rem] object-cover"
              />
            ) : (
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[0.35rem] bg-neutral-900 text-sm font-bold text-white">
                {initials(user.name, user.email)}
              </span>
            )}
            <div>
              <h2 className="text-lg font-semibold text-neutral-900">{user.name ?? "Unnamed user"}</h2>
              <p className="text-sm text-neutral-500">{user.email}</p>
              <div className="mt-1.5 flex flex-wrap gap-1">
                <Badge tone={kybTone(org.kybStatus)}>KYB {org.kybStatus}</Badge>
                <Badge tone={user.emailVerified ? "success" : "neutral"}>
                  {user.emailVerified ? "email verified" : "email unverified"}
                </Badge>
                <Badge tone={user.onboardingCompleted ? "blue" : "neutral"}>
                  {user.onboardingCompleted ? "onboarded" : "onboarding pending"}
                </Badge>
                <Badge>{user.role}</Badge>
              </div>
            </div>
          </div>
          <div className="text-right text-xs text-neutral-500">
            <p>Joined {formatDateTime(user.createdAt)}</p>
            <p>Org since {formatDateTime(org.createdAt)}</p>
            {org.username && <p className="font-medium text-neutral-700">@{org.username}</p>}
          </div>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Held" value={`$${formatUsdc(money.held)}`} sub="Liquid USDC across buckets" accent tooltip="Sum of all bucket balances for this organization." />
        <StatCard label="Sent" value={`$${formatUsdc(money.sent)}`} sub="Confirmed outflows" />
        <StatCard label="Received" value={`$${formatUsdc(money.received)}`} sub="Confirmed inflows" />
        <StatCard label="Offramped" value={`$${formatUsdc(money.offramped)}`} sub="Completed bank offramps" />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="p-4 lg:col-span-2">
          <SectionHeader title="Activity - last 6 months" description="This organization's confirmed money flow" />
          <div className="mt-4">
            <FlowChart data={data.monthly} height={170} />
          </div>
        </Card>

        <Card className="p-4">
          <SectionHeader title="Feature usage" description="How this account interacts with Comparta" />
          <div className="mt-4 grid grid-cols-2 gap-3">
            {usage.map((item) => (
              <div key={item.label} className="rounded-[0.35rem] border border-neutral-100 bg-neutral-50 px-3 py-2">
                <p className="text-lg font-semibold text-neutral-900">{item.value}</p>
                <p className="text-[10px] uppercase tracking-wide text-neutral-500">{item.label}</p>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="p-4">
          <SectionHeader title="Bucket balances" description="Internal ledger accounts" />
          <div className="mt-4 space-y-3">
            {buckets.map((bucket) => (
              <div key={bucket.id}>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 font-medium text-neutral-700">
                    {bucket.name}
                    <Badge tone="neutral">{bucket.type}</Badge>
                    {bucket.archived && <Badge tone="warn">archived</Badge>}
                  </span>
                  <span className="font-medium text-neutral-900">${formatUsdc(bucket.balance)}</span>
                </div>
                <ProgressBar
                  label=""
                  value={Math.max(0, bucket.balance)}
                  total={bucketTotal}
                  caption={`${percent(Math.max(0, bucket.balance), bucketTotal)}%`}
                />
              </div>
            ))}
            {buckets.length === 0 && <EmptyState message="No buckets." />}
          </div>
        </Card>

        <Card className="p-4">
          <SectionHeader title="Edit user & organization" description="Changes apply immediately" />
          <div className="mt-4">
            <UserEditForm
              user={{
                id: user.id,
                name: user.name,
                email: user.email,
                role: user.role,
                emailVerified: user.emailVerified,
                onboardingCompleted: user.onboardingCompleted,
              }}
              org={{
                legalName: org.legalName,
                country: org.country,
                accountType: org.accountType,
                kybStatus: org.kybStatus,
                preferredCurrencyCode: org.preferredCurrencyCode,
              }}
            />
          </div>
        </Card>
      </div>

      <Card className="p-4">
        <SectionHeader title="Recent transactions" description="Newest on-chain activity for this organization" />
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[680px] text-left text-xs">
            <thead className="text-[10px] uppercase tracking-wide text-neutral-500">
              <tr>
                <th className="py-2 font-semibold">Direction</th>
                <th className="py-2 text-right font-semibold">Amount</th>
                <th className="py-2 font-semibold">Counterparty</th>
                <th className="py-2 font-semibold">Chain</th>
                <th className="py-2 font-semibold">Status</th>
                <th className="py-2 font-semibold">When</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {data.recentTx.map((tx) => (
                <tr key={tx.id}>
                  <td className="py-2.5">
                    <Badge tone={tx.direction === "IN" ? "success" : "neutral"}>{tx.direction}</Badge>
                  </td>
                  <td className="py-2.5 text-right font-medium">${formatUsdc(tx.amount)}</td>
                  <td className="py-2.5 font-mono text-[10px] text-neutral-500">
                    <Tooltip label={tx.counterpartyAddress}>
                      {`${tx.counterpartyAddress.slice(0, 8)}…${tx.counterpartyAddress.slice(-6)}`}
                    </Tooltip>
                  </td>
                  <td className="py-2.5 text-neutral-500">{tx.chain}</td>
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

      <Card className="p-4">
        <SectionHeader title="Recent invoices" description="Latest invoices issued by this organization" />
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[520px] text-left text-xs">
            <thead className="text-[10px] uppercase tracking-wide text-neutral-500">
              <tr>
                <th className="py-2 font-semibold">Invoice</th>
                <th className="py-2 font-semibold">Status</th>
                <th className="py-2 text-right font-semibold">Total</th>
                <th className="py-2 font-semibold">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {data.recentInvoices.map((inv) => (
                <tr key={inv.id}>
                  <td className="py-2.5 font-mono text-[10px] text-neutral-600">{inv.id.slice(0, 12)}…</td>
                  <td className="py-2.5">
                    <Badge tone={inv.status === "PAID" ? "success" : inv.status === "VOID" ? "danger" : "neutral"}>
                      {inv.status}
                    </Badge>
                  </td>
                  <td className="py-2.5 text-right font-medium">${formatUsdc(inv.total)}</td>
                  <td className="py-2.5 text-neutral-500">{formatDateTime(inv.createdAt)}</td>
                </tr>
              ))}
              {data.recentInvoices.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-neutral-500">
                    No invoices yet.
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
