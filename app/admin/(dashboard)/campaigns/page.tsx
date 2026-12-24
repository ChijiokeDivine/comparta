// app/admin/(dashboard)/campaigns/page.tsx

import type { Metadata } from "next";
import { Download, Mail } from "lucide-react";
import { getCampaignAudience } from "@/lib/admin/queries";
import { percent } from "@/lib/admin/format";
import {
  getAppUrl,
  getCampaignEmailStats,
  getRecentCampaigns,
  isResendConfigured,
  listCampaignTemplates,
} from "@/lib/campaigns/service";
import {
  ACCOUNT_TYPE_VALUES,
  type AccountTypeValue,
  type CampaignAudienceFilters,
} from "@/lib/campaigns/shared";
import CampaignHistory from "../_components/CampaignHistory";
import CampaignWorkspace from "../_components/CampaignWorkspace";
import {
  Card,
  EmptyState,
  ProgressBar,
  SectionHeader,
  StatCard,
} from "../_components/ui";

export const metadata: Metadata = { title: "Campaigns" };

function single(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value ?? undefined;
}

function readFilters(
  sp: Record<string, string | string[] | undefined>
): CampaignAudienceFilters {
  const q = single(sp.q)?.trim().slice(0, 200) || undefined;

  const rawVerified = single(sp.verified);
  const verified =
    rawVerified === "1" || rawVerified === "0" ? rawVerified : undefined;

  const rawAccountType = single(sp.accountType);
  const accountType = ACCOUNT_TYPE_VALUES.includes(
    rawAccountType as AccountTypeValue
  )
    ? (rawAccountType as AccountTypeValue)
    : undefined;

  const rawCountry = single(sp.country)?.trim().toUpperCase();
  const country =
    rawCountry && /^[A-Z]{2}$/.test(rawCountry) ? rawCountry : undefined;

  return { q, verified, accountType, country };
}

export default async function AdminCampaignsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const filters = readFilters(sp);

  const [audience, templates, campaigns, emailStats] = await Promise.all([
    getCampaignAudience(filters),
    listCampaignTemplates(),
    getRecentCampaigns(10),
    getCampaignEmailStats(),
  ]);
  const { summary } = audience;

  const query = new URLSearchParams();
  if (filters.q) query.set("q", filters.q);
  if (filters.verified) query.set("verified", filters.verified);
  if (filters.accountType) query.set("accountType", filters.accountType);
  if (filters.country) query.set("country", filters.country);
  const exportHref = `/api/admin/export/users${
    query.toString() ? `?${query.toString()}` : ""
  }`;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <StatCard
          label="Audience size"
          value={summary.total.toLocaleString()}
          sub="Matching users"
        />
        <StatCard
          label="Reachable"
          value={summary.verified.toLocaleString()}
          sub="Email verified"
          accent
          tooltip="Verified users can receive announcements, updates and conversational emails."
        />
        <StatCard
          label="Unverified"
          value={summary.unverified.toLocaleString()}
          sub="Can get verification nudges"
        />
        <StatCard
          label="Emails sent"
          value={emailStats.totalSent.toLocaleString()}
          sub={`${emailStats.last30Days.toLocaleString()} in the last 30 days`}
          accent
          tooltip="Individual emails accepted by Resend for admin campaigns. Full tracking lives in Recent sends below."
        />
        <StatCard
          label="Countries"
          value={summary.countries.length.toLocaleString()}
          sub="Distinct markets in this audience"
        />
      </div>

      <Card id="audience-filters" className="scroll-mt-20 p-4">
        <SectionHeader
          title="Build an audience"
          description="Filter users, export the list as CSV, or send a personalised email to the people who match."
        />
        <form
          method="get"
          className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5"
        >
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
            {ACCOUNT_TYPE_VALUES.map((type) => (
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
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-5">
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
            <a
              href="#campaign-composer"
              className="inline-flex items-center gap-1.5 rounded-[0.35rem] border border-neutral-300 px-4 py-2 text-xs font-semibold text-neutral-800 transition hover:border-neutral-500"
            >
              <Mail size={14} /> Email this audience
            </a>
            <span className="text-[11px] text-neutral-500">
              {summary.total.toLocaleString()} recipients ·{" "}
              {summary.verified.toLocaleString()} verified ·{" "}
              {summary.unverified.toLocaleString()} unverified
            </span>
          </div>
        </form>
      </Card>

      <CampaignWorkspace
        key={query.toString() || "all-users"}
        recipients={audience.recipients.slice(0, 300)}
        totalRecipients={summary.total}
        summary={{
          total: summary.total,
          verified: summary.verified,
          unverified: summary.unverified,
        }}
        filters={filters}
        templates={templates}
        appUrl={getAppUrl()}
        emailConfigured={isResendConfigured()}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="p-4">
          <SectionHeader
            title="Top countries"
            description="Audience distribution by country"
          />
          <div className="mt-4 space-y-3">
            {summary.countries.slice(0, 8).map((item) => (
              <ProgressBar
                key={item.country}
                label={item.country}
                value={item.count}
                total={summary.total}
                caption={`${item.count} · ${percent(
                  item.count,
                  summary.total
                )}%`}
              />
            ))}
            {summary.countries.length === 0 && (
              <EmptyState message="No recipients match." />
            )}
          </div>
        </Card>

        <Card className="p-4">
          <SectionHeader
            title="Account types"
            description="Audience distribution by account type"
          />
          <div className="mt-4 space-y-3">
            {summary.accountTypes.map((item) => (
              <ProgressBar
                key={item.type}
                label={item.type}
                value={item.count}
                total={summary.total}
                caption={`${item.count} · ${percent(
                  item.count,
                  summary.total
                )}%`}
              />
            ))}
            {summary.accountTypes.length === 0 && (
              <EmptyState message="No recipients match." />
            )}
          </div>
        </Card>
      </div>

      <CampaignHistory
        key={campaigns[0]?.id ?? "empty"}
        campaigns={campaigns}
        stats={emailStats}
      />
    </div>
  );
}
