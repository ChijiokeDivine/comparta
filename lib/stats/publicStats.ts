import { NETWORK_PROFILES } from "@/lib/config/networkProfiles";
import { prisma } from "@/lib/db/prisma";
import {
  EMPTY_MONEY,
  getMonthlyFlows,
  getOrgMoneyMap,
  getSignupSeries,
  type Money,
  type MonthlyPoint,
} from "@/lib/admin/queries";

const ADDRESS_PATTERN = /^0x[a-fA-F0-9]{40}$/;

export interface PublicContract {
  name: string;
  address: string;
  explorerUrl: string;
  networkLabel: string;
}

export interface PublicStats {
  counts: {
    users: number;
    organizations: number;
    verifiedUsers: number;
    activeOrganizations: number;
    wallets: number;
  };
  totals: Money;
  kyb: Array<{ status: string; count: number }>;
  accountTypes: Array<{ type: string; count: number }>;
  monthly: MonthlyPoint[];
  signups: Array<{ label: string; count: number }>;
  contract: PublicContract | null;
  updatedAt: Date;
}

function getMainnetAgentFactory(): PublicContract | null {
  const raw =
    process.env.AGENT_WALLET_FACTORY_ADDRESS_MAIN?.trim() ||
    process.env.AGENT_WALLET_FACTORY_ADDRESS?.trim();
  if (!raw || !ADDRESS_PATTERN.test(raw)) return null;

  return {
    name: "CompartaAgentWalletFactory",
    address: raw,
    explorerUrl: `${NETWORK_PROFILES.mainnet.explorerBaseUrl}/address/${raw}`,
    networkLabel: "Arc mainnet",
  };
}

export async function getPublicStats(): Promise<PublicStats> {
  const [
    userCount,
    verifiedUsers,
    walletCount,
    kybGroups,
    accountTypeGroups,
    moneyMap,
    monthly,
    signups,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.user.count({ where: { emailVerified: { not: null } } }),
    prisma.wallet.count(),
    prisma.organization.groupBy({ by: ["kybStatus"], _count: { _all: true } }),
    prisma.organization.groupBy({ by: ["accountType"], _count: { _all: true } }),
    getOrgMoneyMap(),
    getMonthlyFlows(12),
    getSignupSeries(12),
  ]);

  const totals: Money = { ...EMPTY_MONEY };
  let activeOrganizations = 0;
  for (const money of moneyMap.values()) {
    totals.sent += money.sent;
    totals.received += money.received;
    totals.offramped += money.offramped;
    totals.held += money.held;
    if (money.sent + money.received > 0) activeOrganizations += 1;
  }

  const organizations = kybGroups.reduce((sum, group) => sum + group._count._all, 0);

  return {
    counts: {
      users: userCount,
      organizations,
      verifiedUsers,
      activeOrganizations,
      wallets: walletCount,
    },
    totals,
    kyb: kybGroups
      .map((group) => ({ status: group.kybStatus, count: group._count._all }))
      .sort((a, b) => b.count - a.count),
    accountTypes: accountTypeGroups
      .map((group) => ({ type: group.accountType ?? "UNKNOWN", count: group._count._all }))
      .sort((a, b) => b.count - a.count),
    monthly,
    signups,
    contract: getMainnetAgentFactory(),
    updatedAt: new Date(),
  };
}
