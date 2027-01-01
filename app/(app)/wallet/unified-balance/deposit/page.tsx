// app/(app)/wallet/unified-balance/deposit/page.tsx
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth/auth";
import { prisma } from "@/lib/db/prisma";
import { getBalance } from "@/lib/ledger/engine";
import { toSignedDecimalString } from "@/lib/circle/amount";
import UnifiedDepositForm from "./UnifiedDepositForm";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Fund Unified Balance",
};

export default async function UnifiedBalanceDepositPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.orgId) redirect("/login");

  const [org, wallet, ledgerAccounts] = await Promise.all([
    prisma.organization.findUnique({ where: { id: session.user.orgId }, select: { kybStatus: true } }),
    prisma.wallet.findFirst({ where: { orgId: session.user.orgId } }),
    prisma.ledgerAccount.findMany({
      where: { orgId: session.user.orgId, archived: false },
      orderBy: { name: "asc" },
    }),
  ]);
  if (!org) redirect("/login");

  const buckets = await Promise.all(
    ledgerAccounts.map(async (a) => ({
      id: a.id,
      name: a.name,
      balance: toSignedDecimalString(await getBalance(a.id)),
    }))
  );

  return (
    <div className="mx-auto w-full max-w-xl pb-16 pt-2 sm:pt-4">
      <header className="text-center">
        <h1 className="text-[20px] font-medium leading-none tracking-[-0.02em] text-[#0B1E3F] sm:text-[22px]">
          Fund Unified Balance
        </h1>
        <p className="mt-4 text-xs text-[#7C8CA6]">
          Move USDC from Arc to Circle Gateway.
        </p>
      </header>

      {wallet ? (
        <div className="mt-12">
          <UnifiedDepositForm
            walletAddress={wallet.arcAddress}
            buckets={buckets}
            disabled={false}
          />
        </div>
      ) : (
        <p className="mt-12 text-center text-sm text-[#7C8CA6]">
          No wallet has been provisioned yet.
        </p>
      )}
    </div>
  );
}
