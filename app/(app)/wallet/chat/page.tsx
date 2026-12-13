import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth/auth";
import { listBucketsWithBalances } from "@/lib/buckets/service";
import { listContacts } from "@/lib/contacts/service";
import { listPajBankAccounts } from "@/lib/paj/service";
import ChatClient from "./ChatClient";

export const metadata: Metadata = {
  title: "Chat",
};

export default async function WalletChatPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.orgId) redirect("/login");
  const orgId = session.user.orgId;

  const [buckets, contacts, bankAccounts] = await Promise.all([
    listBucketsWithBalances(orgId, { includeSparkline: false }),
    listContacts(orgId).catch(() => []),
    listPajBankAccounts(orgId).catch(() => []),
  ]);

  return (
    <ChatClient
      buckets={buckets.map((b) => ({ name: b.name, balance: b.balance }))}
      contacts={contacts.slice(0, 6).map((c) => c.displayName)}
      hasBankAccounts={bankAccounts.length > 0}
    />
  );
}
