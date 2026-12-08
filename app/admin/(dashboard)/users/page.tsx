// app/admin/(dashboard)/users/page.tsx

import type { Metadata } from "next";
import { listAdminUsers } from "@/lib/admin/queries";
import { formatUsdc } from "@/lib/admin/format";
import UsersTable from "../_components/UsersTable";
import { StatCard } from "../_components/ui";

export const metadata: Metadata = { title: "Users" };

export default async function AdminUsersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const { q } = await searchParams;
  const rows = await listAdminUsers(q);

  const verified = rows.filter((r) => r.emailVerified).length;
  const funded = rows.filter((r) => r.money.held > 0).length;
  const held = rows.reduce((sum, r) => sum + r.money.held, 0);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Users in view" value={rows.length.toLocaleString()} sub={q ? `Matching “${q}”` : "All platform users"} />
        <StatCard label="Verified" value={verified.toLocaleString()} sub="Email verified" />
        <StatCard label="Funded accounts" value={funded.toLocaleString()} sub="Hold a positive balance" />
        <StatCard label="Held (in view)" value={`$${formatUsdc(held)}`} sub="Liquid USDC across these accounts" accent />
      </div>

      <UsersTable rows={rows} />
    </div>
  );
}
