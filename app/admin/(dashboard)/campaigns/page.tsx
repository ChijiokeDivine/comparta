// app/admin/(dashboard)/campaigns/page.tsx

import type { Metadata } from "next";
import { Download, Users, MailCheck, Globe2 } from "lucide-react";
import { getCampaignAudience, type CampaignFilters } from "@/lib/admin/queries";
import { formatDate, percent } from "@/lib/admin/format";
import {
  Badge,
  Card,
  EmptyState,
  ProgressBar,
  SectionHeader,
  StatCard,
} from "../_components/ui";

export const metadata: Metadata = { title: "Campaigns" };

const ACCOUNT_TYPES = ["STUDENT", "PERSONAL", "BUSINESS", "ORGANIZATION"];

function single(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value ?? undefined;
}

export default async function AdminCampaignsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const filters: CampaignFilters = {
    q: single(sp.q),
    verified: single(sp.verified),
    accountType: single(sp.accountType),
    country: single(sp.country),
  };

  const audience = await getCampaignAudience(filters);
  const { summary, recipients } = audience;

  const query = new URLSearchParams();
  if (filters.q) query.set("q", filters.q);
  if (filters.verified) query.set("verified", filters.verified);
  if (filters.accountType) query.set("accountType", filters.accountType);
  if (filters.country) query.set("country", filters.country);
  const exportHref = `/api/admin/export/users${query.toString() ? `?${query.toString()}` : ""}`;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Audience size" value={summary.total.toLocaleString()} sub="Matching users" />
        <StatCard label="Reachable" value={summary.verified.toLocaleString()} sub="Email verified" accent tooltip="Verified users are safe to include in email campaigns." />
        <StatCard label="Unverified" value={summary.unverified.toLocaleString()} sub="Excluded from verified sends" />
        <StatCard label="Countries" value={summary.countries.length.toLocaleString()} sub="Distinct markets in this audience" />
      </div>

      <Card className="p-4">
        <SectionHeader
          title="Build an audience"
          description="Filter users, then export their name, email and profile data as CSV (opens in Excel)."
        />
        <form method="get" className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
          <input
            name="q"
            defaultValue={filters.q ?? ""}
            placeholder="Name, email or organization"
            className="rounded-[0.35rem] border border-neutral-300 bg-white px-3 py-2 text-sm outline-none focus:border-[#2A5CE6] focus:ring-2 focus:ring-[#2A5CE6]/15 lg:col-span-2"
          />
          <select
            name="verified"
            defaultValue={filters.verified ?? ""}
            className="rounded-[0.35rem] border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-700 outline-none focus:border-[#2A5CE6]"
          >
            <option value="">Any verification</option>
            <option value="1">Verified only</option>
            <option value="0">Unverified only</option>
          </select>
          <select
            name="accountType"
            defaultValue={filters.accountType ?? ""}
            className="rounded-[0.35rem] border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-700 outline-none focus:border-[#2A5CE6]"
          >
            <option value="">Any account type</option>
            {ACCOUNT_TYPES.map((type) => (
              <option key={type} value={type}>
                {type.charAt(0) + type.slice(1).toLowerCase()}
              </option>
            ))}
          </select>
          <input
            name="country"
            defaultValue={filters.country ?? ""}
            maxLength={2}
            placeholder="Country (NG)"
            className="rounded-[0.35rem] border border-neutral-300 bg-white px-3 py-2 text-sm uppercase outline-none focus:border-[#2A5CE6] focus:ring-2 focus:ring-[#2A5CE6]/15"
          />
          <div className="flex items-center gap-2 sm:col-span-2 lg:col-span-5">
            <button
              type="submit"
              className="rounded-[0.35rem] bg-black px-4 py-2 text-xs font-semibold text-white transition hover:bg-neutral-800"
            >
              Apply filters
            </button>
            <a
              href={exportHref}
              className="inline-flex items-center gap-1.5 rounded-[0.35rem] border border-neutral-300 px-4 py-2 text-xs font-semibold text-neutral-800 transition hover:border-neutral-500"
            >
              <Download size={14} /> Download CSV
            </a>
            <span className="text-[11px] text-neutral-500">
              {summary.total.toLocaleString()} recipients · {summary.verified.toLocaleString()} verified
            </span>
          </div>
        </form>
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="p-4">
          <SectionHeader title="Top countries" description="Audience distribution by country" />
          <div className="mt-4 space-y-3">
            {summary.countries.slice(0, 8).map((item) => (
              <ProgressBar
                key={item.country}
                label={item.country}
                value={item.count}
                total={summary.total}
                caption={`${item.count} · ${percent(item.count, summary.total)}%`}
              />
            ))}
            {summary.countries.length === 0 && <EmptyState message="No recipients match." />}
          </div>
        </Card>

        <Card className="p-4">
          <SectionHeader title="Account types" description="Audience distribution by account type" />
          <div className="mt-4 space-y-3">
            {summary.accountTypes.map((item) => (
              <ProgressBar
                key={item.type}
                label={item.type}
                value={item.count}
                total={summary.total}
                caption={`${item.count} · ${percent(item.count, summary.total)}%`}
              />
            ))}
            {summary.accountTypes.length === 0 && <EmptyState message="No recipients match." />}
          </div>
        </Card>
      </div>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 p-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-neutral-900">
            <Users size={16} /> Recipients
          </div>
          <div className="flex items-center gap-2 text-[11px] text-neutral-500">
            <span className="inline-flex items-center gap-1"><MailCheck size={13} /> {summary.verified} verified</span>
            <span className="inline-flex items-center gap-1"><Globe2 size={13} /> {summary.countries.length} countries</span>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-left text-xs">
            <thead className="border-b border-neutral-200 bg-neutral-50 text-[10px] uppercase tracking-wide text-neutral-500">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Name</th>
                <th className="px-4 py-2.5 font-semibold">Email</th>
                <th className="px-4 py-2.5 font-semibold">Organization</th>
                <th className="px-4 py-2.5 font-semibold">Country</th>
                <th className="px-4 py-2.5 font-semibold">Account</th>
                <th className="px-4 py-2.5 font-semibold">Verified</th>
                <th className="px-4 py-2.5 font-semibold">Joined</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {recipients.slice(0, 300).map((r) => (
                <tr key={r.id} className="transition hover:bg-neutral-50">
                  <td className="px-4 py-2.5 font-medium text-neutral-900">{r.name ?? "Unnamed"}</td>
                  <td className="px-4 py-2.5 text-neutral-700">{r.email}</td>
                  <td className="px-4 py-2.5 text-neutral-600">{r.orgName}</td>
                  <td className="px-4 py-2.5 text-neutral-600">{r.country ?? "—"}</td>
                  <td className="px-4 py-2.5 text-neutral-600">{r.accountType ?? "—"}</td>
                  <td className="px-4 py-2.5">
                    <Badge tone={r.emailVerified ? "success" : "neutral"}>
                      {r.emailVerified ? "yes" : "no"}
                    </Badge>
                  </td>
                  <td className="px-4 py-2.5 text-neutral-500">{formatDate(r.createdAt)}</td>
                </tr>
              ))}
              {recipients.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-neutral-500">
                    No recipients match the current filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {recipients.length > 300 && (
          <div className="border-t border-neutral-100 px-4 py-2 text-[11px] text-neutral-500">
            Showing the first 300 of {recipients.length.toLocaleString()}. Export the CSV for the full audience.
          </div>
        )}
      </Card>
    </div>
  );
}
