// app/api/onboarding/tour/route.ts
//
// Marks the dashboard onboarding tour (Driver.js) as completed for the
// signed-in user. Called ONLY when the user clicks "Finish" on the final
// step — closing/skipping the tour early must leave the flag untouched so
// the tour can be offered again later.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { requireAuth, UnauthenticatedError } from "@/lib/auth/kyb-gate";

export async function POST() {
  try {
    const { userId } = await requireAuth();

    const user = await prisma.user.update({
      where: { id: userId },
      data: { onboardingTourCompleted: true },
      select: { onboardingTourCompleted: true },
    });

    return NextResponse.json({
      onboardingTourCompleted: user.onboardingTourCompleted,
    });
  } catch (err) {
    if (err instanceof UnauthenticatedError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[onboarding/tour] failed to mark tour complete", err);
    return NextResponse.json(
      { error: "Failed to update tour status" },
      { status: 500 }
    );
  }
}
