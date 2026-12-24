// app/api/admin/campaigns/send/route.ts
//
// Sends one campaign through Resend, either to hand-picked recipients
// ("selected") or to everyone matching the current audience filters
// ("audience"). Hard limit: 85 recipients per request, enforced here and in
// lib/campaigns/service.ts.

import { NextResponse } from "next/server";
import { z } from "zod";
import { AdminAuthError, assertAdminRequest } from "@/lib/admin/auth";
import {
  CampaignSendError,
  sendCampaign,
} from "@/lib/campaigns/service";
import {
  ACCOUNT_TYPE_VALUES,
  MAX_EMAIL_RECIPIENTS,
  TEMPLATE_KEYS,
  normalizeCopy,
  validateTemplateCopy,
} from "@/lib/campaigns/shared";

export const runtime = "nodejs";

const filtersSchema = z.object({
  q: z.string().trim().max(200).optional(),
  verified: z.enum(["1", "0"]).optional(),
  accountType: z.enum(ACCOUNT_TYPE_VALUES).optional(),
  country: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{2}$/, "Country must be a two-letter code.")
    .transform((value) => value.toUpperCase())
    .optional(),
});

const bodySchema = z.object({
  mode: z.enum(["selected", "audience"]),
  userIds: z
    .array(z.string().min(1).max(80))
    .max(MAX_EMAIL_RECIPIENTS)
    .optional(),
  filters: filtersSchema.optional(),
  templateKey: z.enum(TEMPLATE_KEYS),
  subject: z.string(),
  body: z.string(),
  ctaLabel: z.string().optional().default(""),
  ctaUrl: z.string().optional().default(""),
});

export async function POST(request: Request) {
  try {
    assertAdminRequest(request);
  } catch (err) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }

  const payload = await request.json().catch(() => null);
  const parsed = bodySchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid send request.", issues: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const copy = normalizeCopy({
    subject: parsed.data.subject,
    body: parsed.data.body,
    ctaLabel: parsed.data.ctaLabel,
    ctaUrl: parsed.data.ctaUrl,
  });

  const issues = validateTemplateCopy(copy, { forSend: true });
  if (issues.length > 0) {
    return NextResponse.json(
      { error: issues[0].message, issues },
      { status: 400 }
    );
  }

  try {
    const result = await sendCampaign({
      mode: parsed.data.mode,
      userIds: parsed.data.userIds,
      filters: parsed.data.filters,
      templateKey: parsed.data.templateKey,
      copy,
    });
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof CampaignSendError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("[admin/campaigns/send] failed", err);
    return NextResponse.json(
      { error: "Could not send the campaign. Check Recent sends before trying again." },
      { status: 500 }
    );
  }
}
