// app/api/admin/export/users/route.ts
// Streams a CSV of the current campaign audience. Opens directly in Excel.

import { NextResponse } from "next/server";
import { AdminAuthError, assertAdminRequest } from "@/lib/admin/auth";
import { getExportRows } from "@/lib/admin/queries";

export const runtime = "nodejs";

const COLUMNS = [
  "id",
  "name",
  "email",
  "role",
  "email_verified",
  "onboarding_completed",
  "organization",
  "country",
  "account_type",
  "kyb_status",
  "created_at",
  "total_sent_usdc",
  "total_received_usdc",
  "total_offramped_usdc",
  "held_usdc",
] as const;

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export async function GET(request: Request) {
  try {
    assertAdminRequest(request);
  } catch (err) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }

  const { searchParams } = new URL(request.url);
  const rows = await getExportRows({
    q: searchParams.get("q") ?? undefined,
    verified: searchParams.get("verified") ?? undefined,
    accountType: searchParams.get("accountType") ?? undefined,
    country: searchParams.get("country") ?? undefined,
  });

  const lines = [
    COLUMNS.join(","),
    ...rows.map((row) => COLUMNS.map((column) => csvCell(row[column])).join(",")),
  ];

  const filename = `comparta-users-${new Date().toISOString().slice(0, 10)}.csv`;

  return new NextResponse(`\uFEFF${lines.join("\r\n")}`, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "no-store",
    },
  });
}
