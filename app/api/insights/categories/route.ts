// app/api/insights/categories/route.ts
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth, UnauthenticatedError } from "@/lib/auth/kyb-gate";
import { listActiveCategories } from "@/lib/insights/categorization/seed";
import {
  createCustomCategory,
  InsightsValidationError,
} from "@/lib/insights/categorization/service";

const createSchema = z.object({
  name: z.string().trim().min(1).max(60),
});

export async function GET() {
  try {
    const { orgId } = await requireAuth();
    const categories = await listActiveCategories(orgId);
    return NextResponse.json({ categories });
  } catch (err) {
    if (err instanceof UnauthenticatedError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[insights] list categories failed", err);
    return NextResponse.json({ error: "Failed to load categories" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const { orgId } = await requireAuth();
    const body = await req.json().catch(() => null);
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid category name", issues: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const category = await createCustomCategory(orgId, parsed.data.name);
    return NextResponse.json({ category }, { status: 201 });
  } catch (err) {
    if (err instanceof UnauthenticatedError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (err instanceof InsightsValidationError) {
      return NextResponse.json({ error: err.message }, { status: 422 });
    }
    console.error("[insights] create category failed", err);
    return NextResponse.json({ error: "Failed to create category" }, { status: 500 });
  }
}