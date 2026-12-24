// app/api/admin/users/[id]/route.ts
//
// Admin-only user/org editor. The admin identity is not a Prisma User, so
// this route is guarded by the standalone admin cookie issued after the
// password + TOTP sign-in.

import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { AdminAuthError, assertAdminRequest } from "@/lib/admin/auth";

export const runtime = "nodejs";

const bodySchema = z.object({
  name: z.string().max(200).nullable().optional(),
  email: z.string().email().optional(),
  role: z.enum(["OWNER", "ADMIN", "MEMBER"]).optional(),
  emailVerified: z.boolean().optional(),
  onboardingCompleted: z.boolean().optional(),
  org: z
    .object({
      legalName: z.string().min(1).max(200).optional(),
      country: z.string().max(2).nullable().optional(),
      accountType: z
        .enum(["STUDENT", "PERSONAL", "BUSINESS", "ORGANIZATION"])
        .nullable()
        .optional(),
      kybStatus: z.enum(["PENDING", "APPROVED", "REJECTED"]).optional(),
      preferredCurrencyCode: z.string().max(3).nullable().optional(),
    })
    .optional(),
});

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    assertAdminRequest(request);
  } catch (err) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }

  const { id } = await params;
  const body = await request.json().catch(() => null);
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid request", issues: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const existing = await prisma.user.findUnique({
    where: { id },
    select: { id: true, orgId: true },
  });
  if (!existing) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  const { org, emailVerified, ...userFields } = parsed.data;

  try {
    const updated = await prisma.$transaction(async (tx) => {
      const user = await tx.user.update({
        where: { id },
        data: {
          ...userFields,
          ...(emailVerified !== undefined
            ? { emailVerified: emailVerified ? new Date() : null }
            : {}),
        },
        select: { id: true, email: true, name: true, role: true, emailVerified: true },
      });

      const organization = org
        ? await tx.organization.update({
            where: { id: existing.orgId },
            data: org,
            select: { id: true, legalName: true, kybStatus: true, country: true, accountType: true },
          })
        : null;

      return { user, organization };
    });

    return NextResponse.json(updated);
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === "P2002") {
      return NextResponse.json({ error: "That email is already in use." }, { status: 409 });
    }
    console.error("[admin/users] update failed", err);
    return NextResponse.json({ error: "Update failed" }, { status: 500 });
  }
}
