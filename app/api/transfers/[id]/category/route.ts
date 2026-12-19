// app/api/transfers/[id]/category/route.ts
//
// Manual tagging: sets (or changes) the category of one onchain
// transaction. Future/earlier Untagged transactions to the same
// counterparty wallet inherit the tag via the categorization service.

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth, UnauthenticatedError } from "@/lib/auth/kyb-gate";
import {
  setTransactionCategory,
  InsightsValidationError,
} from "@/lib/insights/categorization/service";

const bodySchema = z.object({
  categoryId: z.string().min(1),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const { orgId } = await requireAuth();

    const body = await req.json().catch(() => null);
    const parsed = bodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request", issues: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const categorization = await setTransactionCategory(
      orgId,
      id,
      parsed.data.categoryId
    );
    return NextResponse.json({ categorization });
  } catch (err) {
    if (err instanceof UnauthenticatedError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (err instanceof InsightsValidationError) {
      return NextResponse.json({ error: err.message }, { status: 422 });
    }
    console.error("[transfers] set category failed", err);
    return NextResponse.json(
      { error: "Failed to tag transaction" },
      { status: 500 }
    );
  }
}
