// lib/admin/format.ts
// Display helpers for the admin console. Money is stored as bigint
// micro-USDC; convert only at the presentation boundary.

export function formatUsdc(amount: bigint | number | string | null | undefined): string {
  if (amount === null || amount === undefined) return "0.00";
  let value: number;
  if (typeof amount === "bigint") value = Number(amount) / 1_000_000;
  else if (typeof amount === "number") value = amount;
  else value = Number(amount);
  if (!Number.isFinite(value)) return "0.00";
  return value.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatCompactUsdc(amount: bigint | number | string | null | undefined): string {
  if (amount === null || amount === undefined) return "$0";
  let value: number;
  if (typeof amount === "bigint") value = Number(amount) / 1_000_000;
  else if (typeof amount === "number") value = amount;
  else value = Number(amount);
  if (!Number.isFinite(value)) return "$0";
  return `$${Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(value)}`;
}

export function formatDate(date: Date | string | null | undefined): string {
  if (!date) return "—";
  const d = typeof date === "string" ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "2-digit" });
}

export function formatDateTime(date: Date | string | null | undefined): string {
  if (!date) return "—";
  const d = typeof date === "string" ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function percent(value: number, total: number): number {
  if (!total || total <= 0) return 0;
  return Math.round((value / total) * 100);
}

export function initials(name: string | null | undefined, email: string): string {
  const source = (name ?? "").trim();
  if (source) {
    const parts = source.split(/\s+/);
    return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
  }
  return email.slice(0, 2).toUpperCase();
}
