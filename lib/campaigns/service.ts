// lib/campaigns/service.ts
//
// Server-side campaign storage and Resend delivery. Admin routes and the
// /admin/campaigns page are the only callers. Every send is capped at 85
// recipients, which fits comfortably inside Resend's 100-email batch limit.

import { Resend } from "resend";
import type { Prisma } from "@/app/generated/prisma/client";
import { getAdminEmail } from "@/lib/admin/auth";
import { prisma } from "@/lib/db/prisma";
import {
  getEmailSender,
  getRecipientEmailIssue,
  senderPurposeForTemplate,
} from "@/lib/notifications/addresses";
import {
  DEFAULT_TEMPLATES,
  MAX_EMAIL_RECIPIENTS,
  TEMPLATE_KEYS,
  TEMPLATE_META,
  buildCampaignEmailHtml,
  buildCampaignEmailText,
  buildPersonalization,
  isEligibleForTemplate,
  normalizeCopy,
  personalizeText,
  validateTemplateCopy,
  type CampaignAudienceFilters,
  type CampaignEmailStats,
  type CampaignRecord,
  type CampaignSendMode,
  type CampaignSendResult,
  type CampaignStatus,
  type CampaignTemplate,
  type EmailTemplateCopy,
  type TemplateKey,
} from "./shared";

const DEFAULT_APP_URL = "https://www.comparta.xyz";

export class CampaignSendError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
    this.name = "CampaignSendError";
  }
}

export function getAppUrl(): string {
  const candidates = [
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.APP_URL,
    process.env.NEXTAUTH_URL,
  ];
  const isProd = process.env.NODE_ENV === "production";

  for (const candidate of candidates) {
    const raw = candidate?.trim();
    if (!raw) continue;
    try {
      const url = new URL(raw);
      const isLocal =
        url.hostname === "localhost" ||
        url.hostname === "127.0.0.1" ||
        url.hostname === "[::1]";
      // Never put localhost links into real emails sent from a production build.
      if (isProd && isLocal) continue;
      const path = url.pathname.replace(/\/+$/, "");
      return `${url.origin}${path}`;
    } catch {
      // Try the next candidate.
    }
  }
  return DEFAULT_APP_URL;
}

export function isResendConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim());
}

export function getCampaignSender(templateKey: TemplateKey) {
  return getEmailSender(senderPurposeForTemplate(templateKey));
}

// ── Templates ────────────────────────────────────────────────────────────

type TemplateRow = {
  key: string;
  subject: string;
  body: string;
  ctaLabel: string | null;
  ctaUrl: string | null;
  updatedAt: Date;
};

function serializeCopy(copy: EmailTemplateCopy) {
  const normalized = normalizeCopy(copy);
  return {
    subject: normalized.subject,
    body: normalized.body,
    ctaLabel: normalized.ctaLabel || null,
    ctaUrl: normalized.ctaUrl || null,
  };
}

function mapTemplate(key: TemplateKey, row: TemplateRow | null): CampaignTemplate {
  const meta = TEMPLATE_META[key];
  const fallback = DEFAULT_TEMPLATES[key];
  return {
    ...meta,
    subject: row?.subject ?? fallback.subject,
    body: row?.body ?? fallback.body,
    ctaLabel: row ? (row.ctaLabel ?? "") : fallback.ctaLabel,
    ctaUrl: row ? (row.ctaUrl ?? "") : fallback.ctaUrl,
    updatedAt: row ? row.updatedAt.toISOString() : null,
  };
}

async function ensureDefaultTemplates(): Promise<void> {
  const existing = await prisma.emailTemplate.findMany({
    where: { key: { in: [...TEMPLATE_KEYS] } },
    select: { key: true },
  });
  const have = new Set(existing.map((row) => row.key));
  const missing = TEMPLATE_KEYS.filter((key) => !have.has(key));
  if (missing.length === 0) return;

  await prisma.emailTemplate.createMany({
    data: missing.map((key) => ({
      key,
      ...serializeCopy(DEFAULT_TEMPLATES[key]),
    })),
    skipDuplicates: true,
  });
}

export async function listCampaignTemplates(): Promise<CampaignTemplate[]> {
  await ensureDefaultTemplates();
  const rows = await prisma.emailTemplate.findMany({
    where: { key: { in: [...TEMPLATE_KEYS] } },
    select: {
      key: true,
      subject: true,
      body: true,
      ctaLabel: true,
      ctaUrl: true,
      updatedAt: true,
    },
  });
  const byKey = new Map(rows.map((row) => [row.key, row]));
  return TEMPLATE_KEYS.map((key) =>
    mapTemplate(key, byKey.get(key) ?? null)
  );
}

export async function saveCampaignTemplate(
  key: TemplateKey,
  copy: EmailTemplateCopy
): Promise<CampaignTemplate> {
  await ensureDefaultTemplates();
  const data = serializeCopy(copy);
  const row = await prisma.emailTemplate.upsert({
    where: { key },
    create: { key, ...data },
    update: data,
    select: {
      key: true,
      subject: true,
      body: true,
      ctaLabel: true,
      ctaUrl: true,
      updatedAt: true,
    },
  });
  return mapTemplate(key, row);
}

// ── History + tracking ──────────────────────────────────────────────────

export async function getRecentCampaigns(limit = 8): Promise<CampaignRecord[]> {
  const rows = await prisma.emailCampaign.findMany({
    orderBy: { createdAt: "desc" },
    take: limit,
    select: {
      id: true,
      templateKey: true,
      templateName: true,
      subject: true,
      mode: true,
      recipientCount: true,
      sentCount: true,
      failedCount: true,
      status: true,
      createdAt: true,
      completedAt: true,
      sends: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          email: true,
          name: true,
          status: true,
          resendId: true,
          error: true,
          sentAt: true,
          createdAt: true,
        },
      },
    },
  });

  return rows.map((campaign) => ({
    id: campaign.id,
    templateKey: campaign.templateKey,
    templateName: campaign.templateName,
    subject: campaign.subject,
    mode: campaign.mode,
    recipientCount: campaign.recipientCount,
    sentCount: campaign.sentCount,
    failedCount: campaign.failedCount,
    status: campaign.status as CampaignStatus,
    createdAt: campaign.createdAt.toISOString(),
    completedAt: campaign.completedAt?.toISOString() ?? null,
    sends: campaign.sends.map((send) => ({
      id: send.id,
      email: send.email,
      name: send.name,
      status: send.status,
      resendId: send.resendId,
      error: send.error,
      sentAt: send.sentAt?.toISOString() ?? null,
      createdAt: send.createdAt.toISOString(),
    })),
  }));
}

export async function getCampaignEmailStats(): Promise<CampaignEmailStats> {
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const [totalSent, last30Days] = await Promise.all([
    prisma.emailSend.count({ where: { status: "SENT" } }),
    prisma.emailSend.count({
      where: { status: "SENT", sentAt: { gte: since } },
    }),
  ]);
  return { totalSent, last30Days };
}

// ── Recipient resolution ────────────────────────────────────────────────

const recipientSelect = {
  id: true,
  email: true,
  name: true,
  emailVerified: true,
  organization: { select: { legalName: true } },
} satisfies Prisma.UserSelect;

type SelectedUser = Prisma.UserGetPayload<{ select: typeof recipientSelect }>;

type ResolvedRecipient = {
  id: string;
  email: string;
  name: string | null;
  orgName: string;
};

function toResolvedRecipient(user: SelectedUser): ResolvedRecipient {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    orgName: user.organization.legalName,
  };
}

function buildAudienceWhere(
  filters: CampaignAudienceFilters | undefined,
  templateKey: TemplateKey
): Prisma.UserWhereInput | null {
  const value = filters ?? {};
  const where: Prisma.UserWhereInput = {};

  const q = value.q?.trim();
  if (q) {
    where.OR = [
      { email: { contains: q, mode: "insensitive" } },
      { name: { contains: q, mode: "insensitive" } },
      { organization: { legalName: { contains: q, mode: "insensitive" } } },
    ];
  }

  const orgWhere: Prisma.OrganizationWhereInput = {};
  if (value.accountType) orgWhere.accountType = value.accountType;
  const country = value.country?.trim().toUpperCase();
  if (country) orgWhere.country = country;
  if (Object.keys(orgWhere).length > 0) where.organization = { is: orgWhere };

  if (value.verified === "1") where.emailVerified = { not: null };
  else if (value.verified === "0") where.emailVerified = null;

  if (templateKey === "verification") {
    // The verification nudge is only for people who haven't confirmed yet.
    if (where.emailVerified && where.emailVerified !== null) return null;
    where.emailVerified = null;
  } else {
    if (where.emailVerified === null) return null;
    where.emailVerified = { not: null };
  }

  return where;
}

function ineligibleMessage(templateKey: TemplateKey): string {
  return templateKey === "verification"
    ? "The email-verification nudge can only go to people whose email isn't verified yet."
    : "Only people with a verified email can receive this template. Verify them first or choose another template.";
}

async function resolveRecipients(input: {
  mode: CampaignSendMode;
  userIds?: string[];
  filters?: CampaignAudienceFilters;
  templateKey: TemplateKey;
}): Promise<ResolvedRecipient[]> {
  if (input.mode === "selected") {
    const ids = [...new Set(input.userIds ?? [])];
    if (ids.length === 0) {
      throw new CampaignSendError(400, "Select at least one recipient.");
    }
    if (ids.length > MAX_EMAIL_RECIPIENTS) {
      throw new CampaignSendError(
        400,
        `You can send to up to ${MAX_EMAIL_RECIPIENTS} recipients at a time.`
      );
    }

    const users = await prisma.user.findMany({
      where: { id: { in: ids } },
      select: recipientSelect,
    });
    if (users.length !== ids.length) {
      throw new CampaignSendError(
        409,
        "Some selected recipients no longer exist. Refresh the page and try again."
      );
    }

    const ineligible = users.filter(
      (user) =>
        !isEligibleForTemplate(input.templateKey, Boolean(user.emailVerified))
    );
    if (ineligible.length > 0) {
      throw new CampaignSendError(
        400,
        `${ineligible.length} selected ${
          ineligible.length === 1 ? "recipient can't" : "recipients can't"
        } receive this template. ${ineligibleMessage(input.templateKey)}`
      );
    }

    return users.map(toResolvedRecipient);
  }

  const where = buildAudienceWhere(input.filters, input.templateKey);
  if (!where) {
    throw new CampaignSendError(
      400,
      "No eligible recipients match these filters for this template."
    );
  }

  // Fetch one extra row so an over-limit audience fails before any send.
  const users = await prisma.user.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: MAX_EMAIL_RECIPIENTS + 1,
    select: recipientSelect,
  });
  if (users.length > MAX_EMAIL_RECIPIENTS) {
    throw new CampaignSendError(
      400,
      `More than ${MAX_EMAIL_RECIPIENTS} eligible recipients match these filters. Narrow the filters or select recipients individually.`
    );
  }
  if (users.length === 0) {
    throw new CampaignSendError(
      400,
      input.templateKey === "verification"
        ? "No unverified recipients match these filters."
        : "No verified recipients match these filters."
    );
  }

  return users.map(toResolvedRecipient);
}

function filtersToJson(
  filters: CampaignAudienceFilters | undefined
): Prisma.InputJsonObject {
  const out: Record<string, string> = {};
  if (!filters) return out;
  const q = filters.q?.trim();
  if (q) out.q = q;
  if (filters.verified) out.verified = filters.verified;
  if (filters.accountType) out.accountType = filters.accountType;
  const country = filters.country?.trim().toUpperCase();
  if (country) out.country = country;
  return out as Prisma.InputJsonObject;
}

// ── Sending ──────────────────────────────────────────────────────────────

export type SendCampaignInput = {
  mode: CampaignSendMode;
  userIds?: string[];
  filters?: CampaignAudienceFilters;
  templateKey: TemplateKey;
  copy: EmailTemplateCopy;
};

export async function sendCampaign(
  input: SendCampaignInput
): Promise<CampaignSendResult> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    throw new CampaignSendError(
      503,
      "Email sending is not configured. Add RESEND_API_KEY to the environment."
    );
  }

  const copy = normalizeCopy(input.copy);
  const issues = validateTemplateCopy(copy, { forSend: true });
  if (issues.length > 0) {
    throw new CampaignSendError(400, issues[0].message);
  }

  const recipients = await resolveRecipients(input);
  const meta = TEMPLATE_META[input.templateKey];
  const storedFilters = filtersToJson(input.filters);

  const campaign = await prisma.$transaction(async (tx) => {
    const created = await tx.emailCampaign.create({
      data: {
        templateKey: input.templateKey,
        templateName: meta.name,
        subject: copy.subject,
        body: copy.body,
        ctaLabel: copy.ctaLabel || null,
        ctaUrl: copy.ctaUrl || null,
        mode: input.mode,
        filters: input.mode === "audience" ? storedFilters : undefined,
        recipientCount: recipients.length,
        status: "SENDING",
        createdBy: getAdminEmail(),
      },
      select: { id: true },
    });

    await tx.emailSend.createMany({
      data: recipients.map((recipient) => ({
        campaignId: created.id,
        userId: recipient.id,
        email: recipient.email,
        name: recipient.name,
        status: "PENDING" as const,
      })),
    });

    return created;
  });

  const pending = await prisma.emailSend.findMany({
    where: { campaignId: campaign.id },
    select: { id: true, userId: true },
  });
  const sendIdByUser = new Map<string, string>();
  for (const row of pending) {
    if (row.userId) sendIdByUser.set(row.userId, row.id);
  }

  const appUrl = getAppUrl();
  const { from, replyTo } = getCampaignSender(input.templateKey);
  const resend = new Resend(apiKey);

  const payload = recipients.map((recipient) => {
    const vars = buildPersonalization(
      {
        name: recipient.name,
        email: recipient.email,
        orgName: recipient.orgName,
      },
      appUrl
    );
    return {
      from,
      to: [recipient.email],
      replyTo,
      subject: personalizeText(copy.subject, vars),
      html: buildCampaignEmailHtml(copy, vars),
      text: buildCampaignEmailText(copy, vars),
      tags: [
        { name: "category", value: "admin-campaign" },
        { name: "template", value: input.templateKey },
        { name: "campaign", value: campaign.id },
      ],
    };
  });

  type DeliveryOutcome = { providerId: string | null; error: string | null };
  const outcomes = new Map<string, DeliveryOutcome>();

  const sendable: Array<{
    index: number;
    recipient: ResolvedRecipient;
    payload: (typeof payload)[number];
  }> = [];

  recipients.forEach((recipient, index) => {
    const issue = getRecipientEmailIssue(recipient.email);
    if (issue) {
      outcomes.set(recipient.id, { providerId: null, error: issue });
    } else {
      sendable.push({ index, recipient, payload: payload[index] });
    }
  });

  if (sendable.length > 0) {
    // Resend validates batch.send atomically: one bad recipient rejects every
    // address in the batch. Try the fast path first, then fall back to
    // one-by-one delivery so valid recipients still get their email and each
    // failure carries its own error.
    let batchCompleted = false;
    try {
      const { data, error } = await resend.batch.send(
        sendable.map((item) => item.payload),
        { idempotencyKey: `campaign-${campaign.id}` }
      );
      if (!error && data && Array.isArray(data.data) && data.data.length > 0) {
        const returned = data.data;
        sendable.forEach((item, index) => {
          const providerId = returned[index]?.id ?? null;
          outcomes.set(
            item.recipient.id,
            providerId
              ? { providerId, error: null }
              : {
                  providerId: null,
                  error: "Resend didn't return a confirmation for this recipient.",
                }
          );
        });
        batchCompleted = true;
      }
    } catch {
      // Fall through to individual delivery below.
    }

    if (!batchCompleted) {
      const concurrency = 4;
      let cursor = 0;
      const workers = Array.from(
        { length: Math.min(concurrency, sendable.length) },
        async () => {
          while (cursor < sendable.length) {
            const item = sendable[cursor++];
            const sendId = sendIdByUser.get(item.recipient.id) as string;
            try {
              const { data, error } = await resend.emails.send(item.payload, {
                idempotencyKey: `campaign-${campaign.id}-${sendId}`,
              });
              if (error || !data?.id) {
                outcomes.set(item.recipient.id, {
                  providerId: null,
                  error: (error?.message ??
                    "Resend didn't return a confirmation for this recipient.").slice(0, 1000),
                });
              } else {
                outcomes.set(item.recipient.id, {
                  providerId: data.id,
                  error: null,
                });
              }
            } catch (err) {
              outcomes.set(item.recipient.id, {
                providerId: null,
                error: (
                  err instanceof Error ? err.message : "The Resend request failed."
                ).slice(0, 1000),
              });
            }
          }
        }
      );
      await Promise.all(workers);
    }
  }

  const sentAt = new Date();
  const errors: Array<{ email: string; error: string }> = [];
  let sent = 0;

  const updates = recipients.map((recipient) => {
    const sendId = sendIdByUser.get(recipient.id) as string;
    const outcome = outcomes.get(recipient.id) ?? {
      providerId: null,
      error: "Resend didn't return a confirmation for this recipient.",
    };
    if (outcome.providerId) {
      sent += 1;
      return prisma.emailSend.update({
        where: { id: sendId },
        data: {
          status: "SENT",
          resendId: outcome.providerId,
          sentAt,
          error: null,
        },
      });
    }

    const error = outcome.error ?? "Resend didn't return a confirmation for this recipient.";
    errors.push({ email: recipient.email, error });
    return prisma.emailSend.update({
      where: { id: sendId },
      data: { status: "FAILED", error },
    });
  });

  await prisma.$transaction(updates);

  const failed = recipients.length - sent;
  const status: CampaignStatus =
    failed === 0 ? "SENT" : sent > 0 ? "PARTIAL" : "FAILED";
  await prisma.emailCampaign.update({
    where: { id: campaign.id },
    data: {
      sentCount: sent,
      failedCount: failed,
      status,
      completedAt: new Date(),
    },
  });

  return {
    ok: failed === 0,
    campaignId: campaign.id,
    total: recipients.length,
    sent,
    failed,
    errors,
  };
}
