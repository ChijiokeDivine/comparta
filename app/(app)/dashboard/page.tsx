// app/(app)/dashboard/page.tsx
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth/auth";
import { prisma } from "@/lib/db/prisma";
import { getDashboardSummary } from "@/lib/insights/dashboard/getDashboardSummary";
import DashboardRealtimeClient from "./_components/DashboardRealtimeClient";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Dashboard",
};

const SIGNOUT_REDIRECT = "/api/auth/signout?callbackUrl=%2Flogin";

export default async function DashboardPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.orgId) redirect("/login");

  if (!session.user.onboardingCompleted) {
    redirect("/onboarding");
  }

  const [org, wallet, user] = await Promise.all([
    prisma.organization.findUnique({
      where: { id: session.user.orgId },
      select: { id: true },
    }),
    prisma.wallet.findFirst({
      where: { orgId: session.user.orgId },
      select: { arcAddress: true, chain: true },
    }),
    prisma.user.findUnique({
      where: { id: session.user.id },
      select: { onboardingTourCompleted: true },
    }),
  ]);
  if (!org) redirect(SIGNOUT_REDIRECT);

  const summary = await getDashboardSummary(session.user.orgId);
  const financialActionsDisabled = false;
  const canManage =
    session.user.role === "OWNER" || session.user.role === "ADMIN";
  const showOnboardingTour = Boolean(user && !user.onboardingTourCompleted);

  return (
    <DashboardRealtimeClient
      initialSummary={summary}
      financialActionsDisabled={financialActionsDisabled}
      wallet={wallet}
      canManage={canManage}
      showOnboardingTour={showOnboardingTour}
    />
  );
}