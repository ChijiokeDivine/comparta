"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Search, Download, Pencil, ExternalLink, X } from "lucide-react";
import { formatDate, formatUsdc, initials } from "@/lib/admin/format";
import UserEditForm from "./UserEditForm";
import { Badge, Card } from "./ui";

export type UserRow = {
  id: string;
  email: string;
  name: string | null;
  image: string | null;
  role: string;
  emailVerified: boolean;
  onboardingCompleted: boolean;
  createdAt: string;
  org: {
    id: string;
    legalName: string;
    username: string | null;
    kybStatus: string;
    country: string | null;
    accountType: string | null;
  };
  money: { sent: number; received: number; offramped: number; held: number };
  activity: {
    invoices: number;
    paymentLinks: number;
    payrollRuns: number;
    recurringTransfers: number;
    contacts: number;
    pajOrders: number;
    savingsRules: number;
    allocationRules: number;
  };
};

function kybTone(status: string) {
  if (status === "APPROVED") return "success";
  if (status === "REJECTED") return "danger";
  return "warn";
}

export default function UsersTable({
  rows,
}: {
  rows: UserRow[];
}) {
  const [query, setQuery] = useState("");
  const [verified, setVerified] = useState("all");
  const [selected, setSelected] = useState<UserRow | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (verified === "yes" && !row.emailVerified) return false;
      if (verified === "no" && row.emailVerified) return false;
      if (!q) return true;
      return (
        row.email.toLowerCase().includes(q) ||
        (row.name ?? "").toLowerCase().includes(q) ||
        row.org.legalName.toLowerCase().includes(q) ||
        (row.org.username ?? "").toLowerCase().includes(q)
      );
    });
  }, [rows, query, verified]);

  const exportHref = (() => {
    const params = new URLSearchParams();
    if (query.trim()) params.set("q", query.trim());
    if (verified === "yes") params.set("verified", "1");
    if (verified === "no") params.set("verified", "0");
    const suffix = params.toString();
    return `/api/admin/export/users${suffix ? `?${suffix}` : ""}`;
  })();

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 p-4">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1">
            <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-neutral-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name, email, organization or username…"
              className="w-full rounded-[0.35rem] border border-neutral-300 bg-white py-2 pl-8 pr-3 text-sm outline-none transition focus:border-[#2A5CE6] focus:ring-2 focus:ring-[#2A5CE6]/15"
            />
          </div>
          <select
            value={verified}
            onChange={(e) => setVerified(e.target.value)}
            className="rounded-[0.35rem] border border-neutral-300 bg-white px-2.5 py-2 text-xs text-neutral-700 outline-none focus:border-[#2A5CE6]"
          >
            <option value="all">All verification</option>
            <option value="yes">Verified only</option>
            <option value="no">Unverified only</option>
          </select>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-neutral-500">{filtered.length} users</span>
          <a
            href={exportHref}
            className="inline-flex items-center gap-1.5 rounded-[0.35rem] bg-black px-3 py-2 text-xs font-semibold text-white transition hover:bg-neutral-800"
          >
            <Download size={14} />
            Export CSV
          </a>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[980px] text-left text-xs">
          <thead className="border-b border-neutral-200 bg-neutral-50 text-[10px] uppercase tracking-wide text-neutral-500">
            <tr>
              <th className="px-4 py-2.5 font-semibold">User</th>
              <th className="px-4 py-2.5 font-semibold">Organization</th>
              <th className="px-4 py-2.5 font-semibold">Status</th>
              <th className="px-4 py-2.5 text-right font-semibold">Held</th>
              <th className="px-4 py-2.5 text-right font-semibold">Sent</th>
              <th className="px-4 py-2.5 text-right font-semibold">Received</th>
              <th className="px-4 py-2.5 text-right font-semibold">Offramped</th>
              <th className="px-4 py-2.5 font-semibold">Usage</th>
              <th className="px-4 py-2.5 font-semibold">Joined</th>
              <th className="px-4 py-2.5 text-right font-semibold">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {filtered.map((row) => (
              <tr key={row.id} className="transition hover:bg-neutral-50">
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2.5">
                    {row.image ? (
                      <img
                        src={row.image}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="h-8 w-8 shrink-0 rounded-[0.35rem] object-cover"
                      />
                    ) : (
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[0.35rem] bg-neutral-900 text-[10px] font-bold text-white">
                        {initials(row.name, row.email)}
                      </span>
                    )}
                    <div className="min-w-0">
                      <p className="truncate font-medium text-neutral-900">{row.name ?? "Unnamed"}</p>
                      <p className="truncate text-neutral-500">{row.email}</p>
                    </div>
                  </div>
                </td>
                <td className="px-4 py-3">
                  <p className="font-medium text-neutral-800">{row.org.legalName}</p>
                  <p className="text-neutral-500">
                    {row.org.username ? `@${row.org.username}` : "no username"}
                  </p>
                </td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap gap-1">
                    <Badge tone={kybTone(row.org.kybStatus)}>{row.org.kybStatus}</Badge>
                    <Badge tone={row.emailVerified ? "success" : "neutral"}>
                      {row.emailVerified ? "verified" : "unverified"}
                    </Badge>
                  </div>
                </td>
                <td className="px-4 py-3 text-right font-medium text-neutral-900">
                  ${formatUsdc(row.money.held)}
                </td>
                <td className="px-4 py-3 text-right text-neutral-700">
                  ${formatUsdc(row.money.sent)}
                </td>
                <td className="px-4 py-3 text-right text-neutral-700">
                  ${formatUsdc(row.money.received)}
                </td>
                <td className="px-4 py-3 text-right text-neutral-700">
                  ${formatUsdc(row.money.offramped)}
                </td>
                <td className="px-4 py-3 text-neutral-500">
                  <span title="Invoices · Payment links · Payroll runs · Recurring · Contacts">
                    {row.activity.invoices}/{row.activity.paymentLinks}/{row.activity.payrollRuns}/
                    {row.activity.recurringTransfers}/{row.activity.contacts}
                  </span>
                </td>
                <td className="px-4 py-3 text-neutral-500">{formatDate(row.createdAt)}</td>
                <td className="px-4 py-3">
                  <div className="flex items-center justify-end gap-1">
                    <Link
                      href={`/admin/users/${row.id}`}
                      className="inline-flex items-center gap-1 rounded-[0.35rem] border border-neutral-200 px-2 py-1.5 text-[11px] font-medium text-neutral-700 transition hover:border-neutral-400"
                    >
                      <ExternalLink size={12} /> View
                    </Link>
                    <button
                      onClick={() => setSelected(row)}
                      className="inline-flex items-center gap-1 rounded-[0.35rem] border border-neutral-200 px-2 py-1.5 text-[11px] font-medium text-neutral-700 transition hover:border-neutral-400"
                    >
                      <Pencil size={12} /> Edit
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={10} className="px-4 py-10 text-center text-neutral-500">
                  No users match the current filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {selected && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 sm:items-center">
          <div className="w-full max-w-2xl rounded-[0.35rem] border border-neutral-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-neutral-200 px-5 py-3">
              <div>
                <h3 className="text-sm font-semibold text-neutral-900">Edit user</h3>
                <p className="text-xs text-neutral-500">{selected.email}</p>
              </div>
              <button
                onClick={() => setSelected(null)}
                className="rounded-[0.35rem] border border-neutral-200 p-1.5 text-neutral-500 hover:border-neutral-400"
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>
            <div className="p-5">
              <UserEditForm
                user={{
                  id: selected.id,
                  name: selected.name,
                  email: selected.email,
                  role: selected.role,
                  emailVerified: selected.emailVerified,
                  onboardingCompleted: selected.onboardingCompleted,
                }}
                org={{
                  legalName: selected.org.legalName,
                  country: selected.org.country,
                  accountType: selected.org.accountType,
                  kybStatus: selected.org.kybStatus,
                }}
                onSaved={() => setSelected(null)}
              />
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}
