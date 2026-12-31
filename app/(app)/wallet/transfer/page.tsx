// app/(app)/wallet/transfer/page.tsx
import Link from "next/link";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { ArrowLeft } from "lucide-react";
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

  const isBankTransfer = initialType === "bank";

  return (
    <div
      className={
        isBankTransfer
          ? "mx-auto w-full max-w-lg space-y-6"
          : "mx-auto w-full max-w-[1000px] pb-16 pt-2 sm:pt-4"
      }
    >
      {!isBankTransfer && (
        <header>
          <Link
            href="/wallet"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#7C8CA6] transition-colors hover:text-[#0B1E3F]"
          >
            <ArrowLeft size={14} />
            Wallet
          </Link>
          <h1 className="mt-5 text-[26px] font-medium leading-none tracking-[-0.02em] text-[#0B1E3F] sm:text-[30px]">
            Move money
          </h1>
          <p className="mt-3 max-w-md text-sm leading-relaxed text-[#7C8CA6]">
            Send USDC to a wallet, move between your buckets, or schedule a
            transfer.
          </p>
        </header>
      )}
      <div className={isBankTransfer ? "" : "mt-10"}>
        <TransferForm
          buckets={buckets}
          disabled={false}
          canManage={canManage}
          initialType={initialType}
          initialTo={prefillTo}
          initialFrom={prefillFrom}
        />
      </div>
    </div>
  );
}
