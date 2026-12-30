// app/(app)/dashboard/_components/ActivityFeed.tsx
import Link from "next/link";
import type { ActivityItem } from "@/lib/insights/dashboard/getDashboardSummary";
import { formatMoney, formatRelativeTime } from "@/app/invoices/_components/format";
import {
  ArrowDownLeft,
  ArrowUpRight,
  ArrowLeftRight,
  BellRing,
  Eye,
  FileCheck2,
  FilePlus2,
  FileText,
  FileX2,
  Send,
  Users,
  Link2,
  Sprout,
  Inbox,
  ChevronRight,
  type LucideIcon,
} from "lucide-react";

const KIND_META: Record<
  ActivityItem["kind"],
  { label: string; icon: LucideIcon }
> = {
  onchain_in: { label: "Payment", icon: ArrowDownLeft },
  onchain_out: { label: "Transfer", icon: ArrowUpRight },
  invoice_event: { label: "Invoice", icon: FileText },
  payroll_run: { label: "Payroll", icon: Users },
  payment_link_payment: { label: "Payment link", icon: Link2 },
  savings_execution: { label: "Savings", icon: Sprout },
  allocation_execution: { label: "Allocation", icon: ArrowLeftRight },
};

// Invoice events each get an icon that matches what actually happened, so
// "created", "sent" and "viewed" read at a glance instead of sharing one
// generic receipt glyph. All icons keep the same neutral treatment.
const INVOICE_EVENT_ICONS: Record<string, LucideIcon> = {
  CREATED: FilePlus2,
  SENT: Send,
  VIEWED: Eye,
  REMINDER_SENT: BellRing,
  PAID: FileCheck2,
  VOID: FileX2,
};

function iconFor(item: ActivityItem): LucideIcon {
  if (item.kind === "invoice_event") {
    const event = INVOICE_EVENT_ICONS[item.status.toUpperCase()];
    if (event) return event;
  }
  return KIND_META[item.kind].icon;
}

const MAX_VISIBLE = 5;

function formatStatus(status: string): string {
  return status
    .toLowerCase()
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export default function ActivityFeed({ items }: { items: ActivityItem[] }) {
  const visible = items.slice(0, MAX_VISIBLE);

  return (
    <div
      className="overflow-hidden rounded-2xl border border-[#E5E9F2] bg-white"
      data-tour="activity"
    >
      {/* Card header */}
      <div className="flex items-center justify-between gap-3 border-b border-[#F2F4F8] px-5 py-4">
        <div>
          <h2 className="text-sm font-semibold text-[#0B1E3F]">Recent activity</h2>
          <p className="mt-0.5 text-[11px] text-[#7C8CA6]">
           
          </p>
        </div>
        <Link
          href="/wallet/transfers"
          className="inline-flex items-center gap-1 rounded-full border border-[#E5E9F2] px-3 py-1.5 text-[11px] font-medium text-[#3E4A6B] transition-colors hover:bg-[#F7F9FC]"
        >
          See all
          <ChevronRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      {items.length === 0 ? (
        <div className="flex flex-col items-center justify-center px-5 py-14 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-full border border-[#E9EDF4] bg-[#F5F7FA] text-[#7C8CA6]">
            <Inbox className="h-5 w-5" strokeWidth={1.8} />
          </span>
          <p className="mt-3 text-sm text-[#7C8CA6]">No activity yet.</p>
          <p className="mt-1 text-xs text-[#A0AEC0]">
            Once money moves, it&apos;ll show up here.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] border-collapse text-left">
            <thead>
              <tr className="border-b border-[#F2F4F8]">
                <th
                  scope="col"
                  className="px-5 py-2.5 text-[10px] font-medium  tracking-wider text-[#7C8CA6]"
                >
                  Event
                </th>
                <th
                  scope="col"
                  className="px-4 py-2.5 text-[10px] font-medium  tracking-wider text-[#7C8CA6]"
                >
                  Type
                </th>
                <th
                  scope="col"
                  className="px-4 py-2.5 text-[10px] font-medium  tracking-wider text-[#7C8CA6]"
                >
                  Status
                </th>
                <th
                  scope="col"
                  className="px-4 py-2.5 text-right text-[10px] font-medium  tracking-wider text-[#7C8CA6]"
                >
                  Amount
                </th>
                <th
                  scope="col"
                  className="px-5 py-2.5 text-right text-[10px] font-medium  tracking-wider text-[#7C8CA6]"
                >
                  Date
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2F4F8] ">
              {visible.map((item) => {
                const meta = KIND_META[item.kind];
                const Icon = iconFor(item);
                return (
                  <tr
                    key={item.id}
                    className="group transition-colors hover:bg-[#F9FAFC]"
                  >
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-3">
                        <span
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#ffffff] bg-[#F5F7FA] text-[#4B5B76]"
                          aria-hidden="true"
                        >
                          <Icon className="h-3.5 w-3.5" strokeWidth={1.9} />
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium text-[#0B1E3F] md:text-[13px]">
                            {item.title}
                          </p>
                      
                        </div>
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5">
                      <span className="inline-flex items-center rounded-full bg-[#F5F7FA] px-2 py-0.5 text-[10px] font-medium text-[#5B6B85]">
                        {meta.label}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5">
                      <span className="inline-flex items-center gap-1.5 text-[11px] text-[#5B6B85]">
                        <span className="h-1.5 w-1.5 rounded-full bg-[#A0AEC0]" />
                        {formatStatus(item.status)}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-right text-xs font-semibold text-[#0B1E3F] tabular-nums md:text-[13px]">
                      {item.amount ? `$${formatMoney(item.amount)}` : "—"}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3.5 text-right">
                      <p className="text-[11px] text-[#5B6B85]">
                        {formatDateTime(item.createdAt)}
                      </p>
                      {/* <p className="mt-0.5 text-[10px] text-[#A0AEC0]">
                        {formatRelativeTime(item.createdAt)}
                      </p> */}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
