// app/api/admin/campaigns/templates/route.ts
//
// Saves admin-edited campaign email copy. Sending snapshots the current
// copy, so saved templates only affect future sends.

import { NextResponse } from "next/server";
import { z } from "zod";
import { AdminAuthError, assertAdminRequest } from "@/lib/admin/auth";
import { saveCampaignTemplate } from "@/lib/campaigns/service";
import {
  TEMPLATE_KEYS,
  normalizeCopy,
  validateTemplateCopy,
} from "@/lib/campaigns/shared";

export const runtime = "nodejs";

const bodySchema = z.object({
  key: z.enum(TEMPLATE_KEYS),
  subject: z.string(),
  body: z.string(),
  ctaLabel: z.string().optional().default(""),
  ctaUrl: z.string().optional().default(""),
});

export async function PATCH(request: Request) {
  try {
    assertAdminRequest(request);
  } catch (err) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }

  const body = await request.json().catch(() => null);
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid template payload.", issues: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const copy = normalizeCopy({
    subject: parsed.data.subject,
    body: parsed.data.body,
    ctaLabel: parsed.data.ctaLabel,
    ctaUrl: parsed.data.ctaUrl,
  });
  const issues = validateTemplateCopy(copy);
  if (issues.length > 0) {
    return NextResponse.json(
      { error: issues[0].message, issues },
      { status: 400 }
    );
  }

  try {
    const template = await saveCampaignTemplate(parsed.data.key, copy);
    return NextResponse.json({ template });
  } catch (err) {
    console.error("[admin/campaigns/templates] save failed", err);
    return NextResponse.json(
      { error: "Could not save the template. Try again." },
      { status: 500 }
    );
  }
}
