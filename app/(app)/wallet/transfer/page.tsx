// app/(app)/wallet/transfer/page.tsx
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth/auth";
import { prisma } from "@/lib/db/prisma";
import { toDecimalString } from "@/lib/circle/amount";
import { getBalance } from "@/lib/ledger/engine";
import TransferForm from "./TransferForm";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "New transfer",
};

type TransferType = "wallet" | "bucket" | "recurring" | "bank";

export default async function NewTransferPage({
  searchParams,
}: {
  searchParams: Promise<{ to?: string; from?: string; type?: string }>;
}) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.orgId) redirect("/login");

  const { to: prefillTo, from: prefillFrom, type } = await searchParams;

  const [org, ledgerAccounts] = await Promise.all([
    prisma.organization.findUnique({ where: { id: session.user.orgId }, select: { kybStatus: true } }),
    prisma.ledgerAccount.findMany({ where: { orgId: session.user.orgId, archived: false } }),
  ]);
  if (!org) redirect("/login");

  const buckets = await Promise.all(
    ledgerAccounts.map(async (a) => ({
      id: a.id,
      name: a.name,
      balance: toDecimalString(await getBalance(a.id)),
    }))
  );

  const canManage = session.user.role === "OWNER" || session.user.role === "ADMIN";
  const initialType: TransferType | undefined =
    type === "wallet" || type === "bucket" || type === "recurring" || type === "bank"
      ? type
      : prefillTo
        ? "wallet"
        : undefined;

  const isBankMobile = initialType === "bank";

  return (
    <div
      className={`mx-auto w-full max-w-lg ${
        isBankMobile ? "md:space-y-6" : "space-y-6"
      }`}
    >
      <h1
        className={`text-xl font-semibold text-[#0B1E3F] ${
          isBankMobile ? "hidden md:block" : ""
        }`}
      >
        New transfer
      </h1>
      <TransferForm
        buckets={buckets}
        disabled={false}
        canManage={canManage}
        initialType={initialType}
        initialTo={prefillTo}
        initialFrom={prefillFrom}
      />
    </div>
  );
}
