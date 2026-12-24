"use client";

import { useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  History,
} from "lucide-react";
import type {
  CampaignEmailStats,
  CampaignRecord,
  CampaignStatus,
  EmailDeliveryStatus,
} from "@/lib/campaigns/shared";
import { Badge, Card, EmptyState } from "./ui";

function statusTone(
  status: CampaignStatus | EmailDeliveryStatus
): "success" | "warn" | "danger" | "blue" {
  if (status === "SENT") return "success";
  if (status === "PARTIAL" || status === "PENDING") return "warn";
  if (status === "FAILED") return "danger";
  return "blue";
}

function statusLabel(status: CampaignStatus | EmailDeliveryStatus): string {
  switch (status) {
    case "SENT":
      return "Sent";
    case "PARTIAL":
      return "Partial";
    case "FAILED":
      return "Failed";
    case "PENDING":
      return "Pending";
    default:
      return "Sending";
  }
}

function formatTimestamp(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  const formatted = date.toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "UTC",
  });
  return `${formatted} UTC`;
}

export default function CampaignHistory({
  campaigns,
  stats,
}: {
  campaigns: CampaignRecord[];
  stats: CampaignEmailStats;
}) {
  const [expandedId, setExpandedId] = useState<string | null>(
    campaigns[0]?.id ?? null
  );

  return (
    <Card>
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-neutral-200 p-4">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-[0.35rem] bg-neutral-100 text-neutral-700">
            <History size={15} />
          </span>
          <div>
            <h2 className="text-sm font-semibold text-neutral-900">
              Recent sends
            </h2>
            <p className="mt-0.5 text-[11px] text-neutral-500">
              Delivery status and time sent for every campaign email.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-4">
          <div className="text-right">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
              Last 30 days
            </p>
            <p className="text-sm font-semibold text-neutral-900">
              {stats.last30Days.toLocaleString()} sent
            </p>
          </div>
          <div className="h-7 w-px bg-neutral-200" />
          <div className="text-right">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
              All time
            </p>
            <p className="text-sm font-semibold text-neutral-900">
              {stats.totalSent.toLocaleString()} sent
            </p>
          </div>
        </div>
      </div>

      {campaigns.length === 0 ? (
        <div className="p-4">
          <EmptyState message="No emails sent yet. Your first campaign will show up here with delivery details and time sent." />
        </div>
      ) : (
        <div className="divide-y divide-neutral-100">
          {campaigns.map((campaign) => {
            const expanded = expandedId === campaign.id;
            return (
              <div key={campaign.id}>
                <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedId(expanded ? null : campaign.id)
                    }
                    aria-expanded={expanded}
                    className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                  >
                    <span className="mt-0.5 text-neutral-400">
                      {expanded ? (
                        <ChevronDown size={15} />
                      ) : (
                        <ChevronRight size={15} />
                      )}
                    </span>
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="break-words text-xs font-semibold text-neutral-900">
                          {campaign.subject}
                        </span>
                        <Badge tone={statusTone(campaign.status)}>
                          {statusLabel(campaign.status)}
                        </Badge>
                      </span>
                      <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-neutral-500">
                        <span>{campaign.templateName}</span>
                        <span>
                          {campaign.mode === "audience"
                            ? "Filtered audience"
                            : "Selected recipients"}
                        </span>
                        <span>
                          {campaign.sentCount.toLocaleString()} sent
                          {campaign.failedCount > 0
                            ? ` · ${campaign.failedCount.toLocaleString()} failed`
                            : ""}
                        </span>
                      </span>
                    </span>
                  </button>
                  <div className="flex shrink-0 items-center gap-2 pl-6 text-right sm:pl-0">
                    <Clock size={13} className="text-neutral-400" />
                    <div>
                      <p className="text-[11px] font-medium text-neutral-700">
                        {formatTimestamp(
                          campaign.completedAt ?? campaign.createdAt
                        )}
                      </p>
                      <p className="text-[10px] text-neutral-400">
                        {campaign.completedAt ? "Completed" : "Started"}
                      </p>
                    </div>
                  </div>
                </div>

                {expanded && (
                  <div className="border-t border-neutral-100 bg-neutral-50/70 px-4 py-3">
                    <div className="overflow-x-auto rounded-[0.35rem] border border-neutral-200 bg-white">
                      <table className="w-full min-w-[760px] text-left text-[11px]">
                        <thead className="border-b border-neutral-200 bg-neutral-50 text-[10px] uppercase tracking-wide text-neutral-500">
                          <tr>
                            <th className="px-3 py-2 font-semibold">
                              Recipient
                            </th>
                            <th className="px-3 py-2 font-semibold">Status</th>
                            <th className="px-3 py-2 font-semibold">
                              Time sent
                            </th>
                            <th className="px-3 py-2 font-semibold">
                              Resend ID
                            </th>
                            <th className="px-3 py-2 font-semibold">
                              Details
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-neutral-100">
                          {campaign.sends.map((send) => (
                            <tr key={send.id}>
                              <td className="px-3 py-2.5">
                                <p className="font-medium text-neutral-900">
                                  {send.name ?? "Unnamed"}
                                </p>
                                <p className="text-neutral-500">{send.email}</p>
                              </td>
                              <td className="px-3 py-2.5">
                                <Badge tone={statusTone(send.status)}>
                                  {statusLabel(send.status)}
                                </Badge>
                              </td>
                              <td className="whitespace-nowrap px-3 py-2.5 text-neutral-600">
                                {send.sentAt
                                  ? formatTimestamp(send.sentAt)
                                  : send.status === "FAILED"
                                    ? formatTimestamp(send.createdAt)
                                    : "—"}
                              </td>
                              <td className="px-3 py-2.5">
                                {send.resendId ? (
                                  <code className="font-mono text-[10px] text-neutral-600">
                                    {send.resendId}
                                  </code>
                                ) : (
                                  <span className="text-neutral-400">—</span>
                                )}
                              </td>
                              <td className="max-w-[280px] px-3 py-2.5">
                                {send.error ? (
                                  <span className="flex items-start gap-1 text-red-600">
                                    <AlertCircle
                                      size={12}
                                      className="mt-0.5 shrink-0"
                                    />
                                    <span className="break-words">
                                      {send.error}
                                    </span>
                                  </span>
                                ) : send.status === "SENT" ? (
                                  <span className="inline-flex items-center gap-1 text-neutral-500">
                                    <CheckCircle2
                                      size={12}
                                      className="shrink-0 text-emerald-600"
                                    />
                                    Accepted by Resend
                                  </span>
                                ) : (
                                  <span className="text-neutral-500">
                                    Waiting on Resend
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))}
                          {campaign.sends.length === 0 && (
                            <tr>
                              <td
                                colSpan={5}
                                className="px-3 py-6 text-center text-neutral-500"
                              >
                                No recipient rows were recorded for this send.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                    <p className="mt-2 text-[10px] text-neutral-400">
                      Times are shown in UTC. Failed rows show the time the
                      attempt was recorded.
                    </p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}
