// lib/admin/queries.ts
//
// Read models for the operator admin console. Everything here is
// platform-wide (across every Organization), which is why it lives apart
// from the tenant-scoped lib/* services.

import { prisma } from "@/lib/db/prisma";

export type Money = {
  sent: number;
  received: number;
  offramped: number;
  held: number;
};

export type Activity = {
  invoices: number;
  paymentLinks: number;
  payrollRuns: number;
  recurringTransfers: number;
  contacts: number;
  pajOrders: number;
  savingsRules: number;
  allocationRules: number;
};

export const EMPTY_MONEY: Money = { sent: 0, received: 0, offramped: 0, held: 0 };
export const EMPTY_ACTIVITY: Activity = {
  invoices: 0,
  paymentLinks: 0,
  payrollRuns: 0,
  recurringTransfers: 0,
  contacts: 0,
  pajOrders: 0,
  savingsRules: 0,
  allocationRules: 0,
};

const MICRO = 1_000_000;
const toUsdc = (amount: bigint | null | undefined): number =>
  amount === null || amount === undefined ? 0 : Number(amount) / MICRO;

function monthKey(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function monthLabel(key: string): string {
  const [year, month] = key.split("-").map(Number);
  return new Date(Date.UTC(year, (month ?? 1) - 1, 1)).toLocaleDateString("en-US", {
    month: "short",
    year: "2-digit",
  });
}

/** Per-organization money totals: sent, received, offramped and held. */
export async function getOrgMoneyMap(): Promise<Map<string, Money>> {
  const [wallets, txGroups, accounts, entryGroups, pajGroups] = await Promise.all([
    prisma.wallet.findMany({ select: { id: true, orgId: true } }),
    prisma.onchainTransaction.groupBy({
      by: ["walletId", "direction"],
      where: { status: "CONFIRMED" },
      _sum: { amount: true },
    }),
    prisma.ledgerAccount.findMany({ select: { id: true, orgId: true } }),
    prisma.ledgerEntry.groupBy({
      by: ["ledgerAccountId", "direction"],
      _sum: { amount: true },
    }),
    prisma.pajOrder.groupBy({
      by: ["orgId"],
      where: { type: "OFFRAMP", status: "COMPLETED" },
      _sum: { tokenAmount: true },
    }),
  ]);

  const map = new Map<string, Money>();
  const get = (orgId: string): Money => {
    let value = map.get(orgId);
    if (!value) {
      value = { ...EMPTY_MONEY };
      map.set(orgId, value);
    }
    return value;
  };

  const walletOrg = new Map(wallets.map((w) => [w.id, w.orgId]));
  for (const group of txGroups) {
    const orgId = walletOrg.get(group.walletId);
    if (!orgId) continue;
    const amount = toUsdc(group._sum.amount);
    if (group.direction === "OUT") get(orgId).sent += amount;
    else get(orgId).received += amount;
  }

  const accountOrg = new Map(accounts.map((a) => [a.id, a.orgId]));
  for (const group of entryGroups) {
    const orgId = accountOrg.get(group.ledgerAccountId);
    if (!orgId) continue;
    const amount = toUsdc(group._sum.amount);
    if (group.direction === "CREDIT") get(orgId).held += amount;
    else get(orgId).held -= amount;
  }

  for (const group of pajGroups) {
    const value = group._sum.tokenAmount;
    if (!value) continue;
    get(group.orgId).offramped += Number(value.toString());
  }

  return map;
}

/** Per-organization feature-usage counters. */
export async function getOrgActivityMap(): Promise<Map<string, Activity>> {
  const [invoices, paymentLinks, payrollRuns, recurringTransfers, contacts, pajOrders, savingsRules, allocationRules] =
    await Promise.all([
      prisma.invoice.groupBy({ by: ["orgId"], _count: { _all: true } }),
      prisma.paymentLink.groupBy({ by: ["orgId"], _count: { _all: true } }),
      prisma.payrollRun.groupBy({ by: ["orgId"], _count: { _all: true } }),
      prisma.recurringTransfer.groupBy({ by: ["orgId"], _count: { _all: true } }),
      prisma.contact.groupBy({ by: ["orgId"], _count: { _all: true } }),
      prisma.pajOrder.groupBy({ by: ["orgId"], _count: { _all: true } }),
      prisma.savingsRule.groupBy({ by: ["orgId"], _count: { _all: true } }),
      prisma.allocationRule.groupBy({ by: ["orgId"], _count: { _all: true } }),
    ]);

  const map = new Map<string, Activity>();
  const get = (orgId: string): Activity => {
    let value = map.get(orgId);
    if (!value) {
      value = { ...EMPTY_ACTIVITY };
      map.set(orgId, value);
    }
    return value;
  };

  for (const g of invoices) get(g.orgId).invoices = g._count._all;
  for (const g of paymentLinks) get(g.orgId).paymentLinks = g._count._all;
  for (const g of payrollRuns) get(g.orgId).payrollRuns = g._count._all;
  for (const g of recurringTransfers) get(g.orgId).recurringTransfers = g._count._all;
  for (const g of contacts) get(g.orgId).contacts = g._count._all;
  for (const g of pajOrders) get(g.orgId).pajOrders = g._count._all;
  for (const g of savingsRules) get(g.orgId).savingsRules = g._count._all;
  for (const g of allocationRules) get(g.orgId).allocationRules = g._count._all;

  return map;
}

export type MonthlyPoint = {
  key: string;
  label: string;
  sent: number;
  received: number;
  offramped: number;
};

/** Last `months` months of confirmed on-chain flows + completed offramps. */
export async function getMonthlyFlows(months = 12): Promise<MonthlyPoint[]> {
  const start = new Date();
  start.setUTCDate(1);
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCMonth(start.getUTCMonth() - (months - 1));

  const [txs, offramps] = await Promise.all([
    prisma.onchainTransaction.findMany({
      where: { status: "CONFIRMED", createdAt: { gte: start } },
      select: { createdAt: true, amount: true, direction: true },
    }),
    prisma.pajOrder.findMany({
      where: { type: "OFFRAMP", status: "COMPLETED", createdAt: { gte: start } },
      select: { createdAt: true, tokenAmount: true },
    }),
  ]);

  const points = new Map<string, MonthlyPoint>();
  for (let i = 0; i < months; i++) {
    const d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, 1));
    const key = monthKey(d);
    points.set(key, { key, label: monthLabel(key), sent: 0, received: 0, offramped: 0 });
  }

  for (const tx of txs) {
    const point = points.get(monthKey(tx.createdAt));
    if (!point) continue;
    if (tx.direction === "OUT") point.sent += toUsdc(tx.amount);
    else point.received += toUsdc(tx.amount);
  }
  for (const order of offramps) {
    const point = points.get(monthKey(order.createdAt));
    if (!point || !order.tokenAmount) continue;
    point.offramped += Number(order.tokenAmount.toString());
  }

  return [...points.values()];
}

/** New users per month for the last `months` months. */
export async function getSignupSeries(months = 12): Promise<Array<{ label: string; count: number }>> {
  const start = new Date();
  start.setUTCDate(1);
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCMonth(start.getUTCMonth() - (months - 1));

  const users = await prisma.user.findMany({
    where: { createdAt: { gte: start } },
    select: { createdAt: true },
  });

  const buckets = new Map<string, number>();
  for (let i = 0; i < months; i++) {
    const d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, 1));
    buckets.set(monthKey(d), 0);
  }
  for (const user of users) {
    const key = monthKey(user.createdAt);
    if (buckets.has(key)) buckets.set(key, (buckets.get(key) ?? 0) + 1);
  }

  return [...buckets.entries()].map(([key, count]) => ({ label: monthLabel(key), count }));
}

export type PlatformOverview = {
  counts: {
    users: number;
    orgs: number;
    verifiedUsers: number;
    activeOrgs: number;
    wallets: number;
  };
  totals: Money;
  kyb: Array<{ status: string; count: number }>;
  accountTypes: Array<{ type: string; count: number }>;
  monthly: MonthlyPoint[];
  signups: Array<{ label: string; count: number }>;
  topOrgs: Array<{
    id: string;
    legalName: string;
    username: string | null;
    kybStatus: string;
    money: Money;
  }>;
  recentUsers: Array<{
    id: string;
    email: string;
    name: string | null;
    createdAt: Date;
    emailVerified: boolean;
    orgName: string;
  }>;
  recentTx: Array<{
    id: string;
    direction: string;
    amount: number;
    status: string;
    createdAt: Date;
    orgName: string;
    counterpartyAddress: string;
  }>;
};

export async function getPlatformOverview(): Promise<PlatformOverview> {
  const [userCount, orgs, verifiedUsers, wallets, kybGroups, accountTypeGroups, moneyMap, monthly, signups] =
    await Promise.all([
      prisma.user.count(),
      prisma.organization.findMany({
        select: { id: true, legalName: true, username: true, kybStatus: true },
      }),
      prisma.user.count({ where: { emailVerified: { not: null } } }),
      prisma.wallet.count(),
      prisma.organization.groupBy({ by: ["kybStatus"], _count: { _all: true } }),
      prisma.organization.groupBy({ by: ["accountType"], _count: { _all: true } }),
      getOrgMoneyMap(),
      getMonthlyFlows(12),
      getSignupSeries(12),
    ]);

  const totals: Money = { ...EMPTY_MONEY };
  for (const money of moneyMap.values()) {
    totals.sent += money.sent;
    totals.received += money.received;
    totals.offramped += money.offramped;
    totals.held += money.held;
  }

  const activeOrgs = [...moneyMap.values()].filter((m) => m.sent + m.received > 0).length;

  const topOrgs = orgs
    .map((org) => ({ ...org, money: moneyMap.get(org.id) ?? { ...EMPTY_MONEY } }))
    .sort((a, b) => b.money.sent + b.money.received - (a.money.sent + a.money.received))
    .slice(0, 8);

  const recentUsers = await prisma.user.findMany({
    orderBy: { createdAt: "desc" },
    take: 8,
    select: {
      id: true,
      email: true,
      name: true,
      createdAt: true,
      emailVerified: true,
      organization: { select: { legalName: true } },
    },
  });

  const recentTxRaw = await prisma.onchainTransaction.findMany({
    orderBy: { createdAt: "desc" },
    take: 10,
    select: {
      id: true,
      direction: true,
      amount: true,
      status: true,
      createdAt: true,
      counterpartyAddress: true,
      wallet: { select: { organization: { select: { legalName: true } } } },
    },
  });

  return {
    counts: {
      users: userCount,
      orgs: orgs.length,
      verifiedUsers,
      activeOrgs,
      wallets,
    },
    totals,
    kyb: kybGroups.map((g) => ({ status: g.kybStatus, count: g._count._all })),
    accountTypes: accountTypeGroups.map((g) => ({
      type: g.accountType ?? "UNKNOWN",
      count: g._count._all,
    })),
    monthly,
    signups,
    topOrgs,
    recentUsers: recentUsers.map((u) => ({
      id: u.id,
      email: u.email,
      name: u.name,
      createdAt: u.createdAt,
      emailVerified: Boolean(u.emailVerified),
      orgName: u.organization.legalName,
    })),
    recentTx: recentTxRaw.map((tx) => ({
      id: tx.id,
      direction: tx.direction,
      amount: toUsdc(tx.amount),
      status: tx.status,
      createdAt: tx.createdAt,
      orgName: tx.wallet.organization.legalName,
      counterpartyAddress: tx.counterpartyAddress,
    })),
  };
}

export type AdminUserRow = {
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
  money: Money;
  activity: Activity;
};

function userSearchWhere(q: string) {
  return {
    OR: [
      { email: { contains: q, mode: "insensitive" as const } },
      { name: { contains: q, mode: "insensitive" as const } },
      { organization: { legalName: { contains: q, mode: "insensitive" as const } } },
    ],
  };
}

export async function listAdminUsers(q?: string, limit = 250): Promise<AdminUserRow[]> {
  const [users, moneyMap, activityMap] = await Promise.all([
    prisma.user.findMany({
      where: q ? userSearchWhere(q) : undefined,
      orderBy: { createdAt: "desc" },
      take: limit,
      select: {
        id: true,
        email: true,
        name: true,
        image: true,
        role: true,
        emailVerified: true,
        onboardingCompleted: true,
        createdAt: true,
        orgId: true,
        organization: {
          select: {
            id: true,
            legalName: true,
            username: true,
            kybStatus: true,
            country: true,
            accountType: true,
          },
        },
      },
    }),
    getOrgMoneyMap(),
    getOrgActivityMap(),
  ]);

  return users.map((u) => ({
    id: u.id,
    email: u.email,
    name: u.name,
    image: u.image,
    role: u.role,
    emailVerified: Boolean(u.emailVerified),
    onboardingCompleted: u.onboardingCompleted,
    createdAt: u.createdAt.toISOString(),
    org: {
      id: u.organization.id,
      legalName: u.organization.legalName,
      username: u.organization.username,
      kybStatus: u.organization.kybStatus,
      country: u.organization.country,
      accountType: u.organization.accountType,
    },
    money: moneyMap.get(u.orgId) ?? { ...EMPTY_MONEY },
    activity: activityMap.get(u.orgId) ?? { ...EMPTY_ACTIVITY },
  }));
}

export type AdminUserDetail = {
  user: {
    id: string;
    email: string;
    name: string | null;
    image: string | null;
    role: string;
    emailVerified: boolean;
    onboardingCompleted: boolean;
    createdAt: string;
    updatedAt: string;
  };
  org: {
    id: string;
    legalName: string;
    username: string | null;
    kybStatus: string;
    country: string | null;
    accountType: string | null;
    preferredCurrencyCode: string | null;
    createdAt: string;
  };
  money: Money;
  buckets: Array<{ id: string; name: string; type: string; archived: boolean; balance: number }>;
  monthly: MonthlyPoint[];
  counts: Activity;
  recentTx: Array<{
    id: string;
    direction: string;
    amount: number;
    status: string;
    chain: string;
    createdAt: string;
    counterpartyAddress: string;
    memo: string | null;
  }>;
  recentInvoices: Array<{ id: string; status: string; total: number; createdAt: string }>;
};

export async function getAdminUserDetail(userId: string): Promise<AdminUserDetail | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      name: true,
      image: true,
      role: true,
      emailVerified: true,
      onboardingCompleted: true,
      createdAt: true,
      updatedAt: true,
      orgId: true,
      organization: {
        select: {
          id: true,
          legalName: true,
          username: true,
          kybStatus: true,
          country: true,
          accountType: true,
          preferredCurrencyCode: true,
          createdAt: true,
        },
      },
    },
  });
  if (!user) return null;

  const orgId = user.orgId;
  const [moneyMap, activityMap, accounts, monthly, recentTx, recentInvoices] = await Promise.all([
    getOrgMoneyMap(),
    getOrgActivityMap(),
    prisma.ledgerAccount.findMany({
      where: { orgId },
      select: { id: true, name: true, type: true, archived: true },
      orderBy: { createdAt: "asc" },
    }),
    getMonthlyFlowsForOrg(orgId, 6),
    prisma.onchainTransaction.findMany({
      where: { wallet: { orgId } },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: {
        id: true,
        direction: true,
        amount: true,
        status: true,
        chain: true,
        createdAt: true,
        counterpartyAddress: true,
        memo: true,
      },
    }),
    prisma.invoice.findMany({
      where: { orgId },
      orderBy: { createdAt: "desc" },
      take: 8,
      select: { id: true, status: true, total: true, createdAt: true },
    }),
  ]);

  const accountIds = accounts.map((a) => a.id);
  const entryGroups = accountIds.length
    ? await prisma.ledgerEntry.groupBy({
        by: ["ledgerAccountId", "direction"],
        where: { ledgerAccountId: { in: accountIds } },
        _sum: { amount: true },
      })
    : [];

  const balanceMap = new Map<string, number>();
  for (const g of entryGroups) {
    const current = balanceMap.get(g.ledgerAccountId) ?? 0;
    const amount = toUsdc(g._sum.amount);
    balanceMap.set(g.ledgerAccountId, g.direction === "CREDIT" ? current + amount : current - amount);
  }

  return {
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      image: user.image,
      role: user.role,
      emailVerified: Boolean(user.emailVerified),
      onboardingCompleted: user.onboardingCompleted,
      createdAt: user.createdAt.toISOString(),
      updatedAt: user.updatedAt.toISOString(),
    },
    org: {
      id: user.organization.id,
      legalName: user.organization.legalName,
      username: user.organization.username,
      kybStatus: user.organization.kybStatus,
      country: user.organization.country,
      accountType: user.organization.accountType,
      preferredCurrencyCode: user.organization.preferredCurrencyCode,
      createdAt: user.organization.createdAt.toISOString(),
    },
    money: moneyMap.get(orgId) ?? { ...EMPTY_MONEY },
    buckets: accounts.map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      archived: a.archived,
      balance: balanceMap.get(a.id) ?? 0,
    })),
    monthly,
    counts: activityMap.get(orgId) ?? { ...EMPTY_ACTIVITY },
    recentTx: recentTx.map((tx) => ({
      id: tx.id,
      direction: tx.direction,
      amount: toUsdc(tx.amount),
      status: tx.status,
      chain: tx.chain,
      createdAt: tx.createdAt.toISOString(),
      counterpartyAddress: tx.counterpartyAddress,
      memo: tx.memo,
    })),
    recentInvoices: recentInvoices.map((inv) => ({
      id: inv.id,
      status: inv.status,
      total: toUsdc(inv.total),
      createdAt: inv.createdAt.toISOString(),
    })),
  };
}

export async function getMonthlyFlowsForOrg(orgId: string, months = 6): Promise<MonthlyPoint[]> {
  const start = new Date();
  start.setUTCDate(1);
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCMonth(start.getUTCMonth() - (months - 1));

  const [txs, offramps] = await Promise.all([
    prisma.onchainTransaction.findMany({
      where: { status: "CONFIRMED", createdAt: { gte: start }, wallet: { orgId } },
      select: { createdAt: true, amount: true, direction: true },
    }),
    prisma.pajOrder.findMany({
      where: { type: "OFFRAMP", status: "COMPLETED", createdAt: { gte: start }, orgId },
      select: { createdAt: true, tokenAmount: true },
    }),
  ]);

  const points = new Map<string, MonthlyPoint>();
  for (let i = 0; i < months; i++) {
    const d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, 1));
    const key = monthKey(d);
    points.set(key, { key, label: monthLabel(key), sent: 0, received: 0, offramped: 0 });
  }
  for (const tx of txs) {
    const point = points.get(monthKey(tx.createdAt));
    if (!point) continue;
    if (tx.direction === "OUT") point.sent += toUsdc(tx.amount);
    else point.received += toUsdc(tx.amount);
  }
  for (const order of offramps) {
    const point = points.get(monthKey(order.createdAt));
    if (!point || !order.tokenAmount) continue;
    point.offramped += Number(order.tokenAmount.toString());
  }
  return [...points.values()];
}

export type CampaignFilters = {
  q?: string;
  verified?: string;
  accountType?: string;
  country?: string;
};

export type CampaignRecipient = {
  id: string;
  name: string | null;
  email: string;
  role: string;
  emailVerified: boolean;
  onboardingCompleted: boolean;
  createdAt: string;
  country: string | null;
  accountType: string | null;
  orgName: string;
  kybStatus: string;
};

export type CampaignAudience = {
  recipients: CampaignRecipient[];
  summary: {
    total: number;
    verified: number;
    unverified: number;
    countries: Array<{ country: string; count: number }>;
    accountTypes: Array<{ type: string; count: number }>;
  };
};

export async function getCampaignAudience(filters: CampaignFilters = {}): Promise<CampaignAudience> {
  const where: Record<string, unknown> = {};
  if (filters.q) where.OR = userSearchWhere(filters.q).OR;
  if (filters.verified === "1") where.emailVerified = { not: null };
  if (filters.verified === "0") where.emailVerified = null;
  if (filters.accountType) where.organization = { accountType: filters.accountType };
  if (filters.country) {
    where.organization = { ...(where.organization as object), country: filters.country };
  }

  const users = await prisma.user.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: 5000,
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      emailVerified: true,
      onboardingCompleted: true,
      createdAt: true,
      organization: {
        select: { legalName: true, country: true, accountType: true, kybStatus: true },
      },
    },
  });

  const recipients: CampaignRecipient[] = users.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    emailVerified: Boolean(u.emailVerified),
    onboardingCompleted: u.onboardingCompleted,
    createdAt: u.createdAt.toISOString(),
    country: u.organization.country,
    accountType: u.organization.accountType,
    orgName: u.organization.legalName,
    kybStatus: u.organization.kybStatus,
  }));

  const countryCounts = new Map<string, number>();
  const typeCounts = new Map<string, number>();
  for (const r of recipients) {
    const country = r.country ?? "Unknown";
    countryCounts.set(country, (countryCounts.get(country) ?? 0) + 1);
    const type = r.accountType ?? "Unknown";
    typeCounts.set(type, (typeCounts.get(type) ?? 0) + 1);
  }

  const verified = recipients.filter((r) => r.emailVerified).length;

  return {
    recipients,
    summary: {
      total: recipients.length,
      verified,
      unverified: recipients.length - verified,
      countries: [...countryCounts.entries()]
        .map(([country, count]) => ({ country, count }))
        .sort((a, b) => b.count - a.count),
      accountTypes: [...typeCounts.entries()]
        .map(([type, count]) => ({ type, count }))
        .sort((a, b) => b.count - a.count),
    },
  };
}

/** Flat rows for CSV export (one row per user). */
export async function getExportRows(filters: CampaignFilters = {}) {
  const [audience, moneyMap] = await Promise.all([getCampaignAudience(filters), getOrgMoneyMap()]);
  const users = await prisma.user.findMany({
    where: { id: { in: audience.recipients.map((r) => r.id) } },
    select: { id: true, orgId: true },
  });
  const orgByUser = new Map(users.map((u) => [u.id, u.orgId]));

  return audience.recipients.map((r) => {
    const money = moneyMap.get(orgByUser.get(r.id) ?? "") ?? { ...EMPTY_MONEY };
    return {
      id: r.id,
      name: r.name ?? "",
      email: r.email,
      role: r.role,
      email_verified: r.emailVerified ? "yes" : "no",
      onboarding_completed: r.onboardingCompleted ? "yes" : "no",
      organization: r.orgName,
      country: r.country ?? "",
      account_type: r.accountType ?? "",
      kyb_status: r.kybStatus,
      created_at: r.createdAt,
      total_sent_usdc: money.sent.toFixed(2),
      total_received_usdc: money.received.toFixed(2),
      total_offramped_usdc: money.offramped.toFixed(2),
      held_usdc: money.held.toFixed(2),
    };
  });
}
