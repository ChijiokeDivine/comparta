// lib/paj/kyc.ts
//
// Per-user identity verification with Paj Cash (BVN/NIN -> WhatsApp OTP).
//
// Sensitive-data handling (see also lib/security/fieldCipher.ts):
//   - BVN/NIN and OTP codes are passed through to Paj and NEVER persisted or
//     logged by Comparta.
//   - While an OTP is pending we persist only Paj's opaque session id and the
//     masked phone, sealed with AES-256-GCM bound to the user's externalUserId.
//   - Paj's customer bio (name, DOB, phone, photo) is never stored.
//   - externalUserId is the Comparta user id (stable, never email/phone) and is
//     stored on the verification row so it can be sent on onramp orders.

import type { Prisma } from "@/app/generated/prisma/client";
import type { PajKycVerification } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/prisma";
import { getEnv } from "@/lib/env";
import { openSensitiveJson, sealSensitiveJson } from "@/lib/security/fieldCipher";
import {
  createPajKycLink,
  createPajKycSession,
  getPajKycCustomer,
  resendPajKycOtp as requestPajKycOtpResend,
  verifyPajKycOtp as submitPajKycOtp,
} from "./api";
import { PajApiError } from "./client";
import { isPajConfigured } from "./config";
import { buildPajKycCallbackUrl } from "./kycLink";
import { ensurePajWebhookRegistered } from "./webhookConfig";
import {
  PAJ_KYC_CONSENT_VERSION,
  type PajKycDeclineCode,
  type PajKycIdType,
  type PajKycStatus,
  type PajKycView,
} from "./kycTypes";
import type {
  PajKycLink,
  PajKycSession,
  PajKycWebhookPayload,
  PajKycWireStatus,
} from "./types";

const PAJ_KYC_SESSION_TTL_MS = 10 * 60 * 1000;
const PAJ_KYC_ID_NUMBER_RE = /^\d{11}$/;
const PAJ_KYC_OTP_RE = /^\d{4,8}$/;

export class PajKycError extends Error {
  constructor(
    message: string,
    public readonly status = 422,
    public readonly code = "PAJ_KYC_ERROR"
  ) {
    super(message);
    this.name = "PajKycError";
  }
}

interface SealedSession {
  sessionId: string;
  maskedPhone: string | null;
}

interface ApplyOptions {
  consentAccepted?: boolean;
}

function isPajKycDeclineCode(value: unknown): value is PajKycDeclineCode {
  return (
    value === "ID_NOT_VERIFIED" ||
    value === "ATTEMPTS_EXCEEDED" ||
    value === "ALREADY_LINKED"
  );
}

function isPajKycStatus(value: unknown): value is PajKycWireStatus {
  return (
    value === "OTP_SENT" ||
    value === "VERIFIED" ||
    value === "IN_REVIEW" ||
    value === "DECLINED"
  );
}

function parseDate(value: string | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function sealSession(
  externalUserId: string,
  sessionId: string,
  maskedPhone: string | null
): string | null {
  return sealSensitiveJson({ sessionId, maskedPhone }, externalUserId);
}

function openSession(row: PajKycVerification): SealedSession | null {
  if (!row.sessionCipher) return null;
  const value = openSensitiveJson<SealedSession>(row.sessionCipher, row.externalUserId);
  if (!value || typeof value.sessionId !== "string" || !value.sessionId) return null;
  return {
    sessionId: value.sessionId,
    maskedPhone: typeof value.maskedPhone === "string" ? value.maskedPhone : null,
  };
}

function activeSession(
  row: PajKycVerification
): { session: SealedSession; expiresAt: Date } | null {
  if (row.status !== "OTP_SENT") return null;
  if (!row.sessionExpiresAt || row.sessionExpiresAt.getTime() <= Date.now()) return null;
  const session = openSession(row);
  if (!session) return null;
  return { session, expiresAt: row.sessionExpiresAt };
}

export function toPajKycView(row: PajKycVerification | null): PajKycView {
  if (!row) {
    return {
      status: "UNVERIFIED",
      tier: null,
      verifiedAt: null,
      declineCode: null,
      maskedPhone: null,
      sessionExpiresAt: null,
      sessionActive: false,
    };
  }

  const active = activeSession(row);
  const status: PajKycStatus = row.status;
  return {
    status,
    tier: row.tier,
    verifiedAt: row.verifiedAt?.toISOString() ?? null,
    declineCode: isPajKycDeclineCode(row.declineCode) ? row.declineCode : null,
    maskedPhone: active ? active.session.maskedPhone : null,
    sessionExpiresAt: active ? active.expiresAt.toISOString() : null,
    sessionActive: Boolean(active),
  };
}

async function ensureKycRow(userId: string): Promise<PajKycVerification> {
  try {
    return await prisma.pajKycVerification.upsert({
      where: { userId },
      create: { userId, externalUserId: userId },
      update: {},
    });
  } catch (err) {
    // Concurrent first-start requests can race on the unique userId; read the
    // winning row instead of failing the request.
    const code =
      typeof err === "object" && err !== null && "code" in err
        ? (err as { code?: unknown }).code
        : undefined;
    if (code === "P2002") {
      const existing = await prisma.pajKycVerification.findUnique({ where: { userId } });
      if (existing) return existing;
    }
    throw err;
  }
}

function applyData(
  row: PajKycVerification,
  result: PajKycSession,
  options: ApplyOptions = {}
): Prisma.PajKycVerificationUpdateInput {
  const now = new Date();
  const consent: Prisma.PajKycVerificationUpdateInput = options.consentAccepted
    ? {
        consentVersion: PAJ_KYC_CONSENT_VERSION,
        consentAcceptedAt: now,
      }
    : {};

  switch (result.status) {
    case "VERIFIED":
      return {
        ...consent,
        status: "VERIFIED",
        tier: result.tier ?? row.tier ?? null,
        verifiedAt: row.verifiedAt ?? now,
        declineCode: null,
        sessionCipher: null,
        sessionExpiresAt: null,
        lastSyncedAt: now,
      };
    case "OTP_SENT": {
      let sessionCipher = row.sessionCipher;
      let sessionExpiresAt = row.sessionExpiresAt;
      if (result.sessionId) {
        const sealed = sealSession(
          row.externalUserId,
          result.sessionId,
          result.maskedPhone ?? null
        );
        if (!sealed) {
          // Never acknowledge an OTP_SENT state we cannot later verify —
          // that would strand the user with an unusable code.
          throw new PajKycError(
            "We couldn't securely start verification. Please try again.",
            500,
            "KYC_STORAGE_ERROR"
          );
        }
        sessionCipher = sealed;
        sessionExpiresAt =
          parseDate(result.expiresAt) ??
          new Date(now.getTime() + PAJ_KYC_SESSION_TTL_MS);
      }
      return {
        ...consent,
        status: "OTP_SENT",
        tier: null,
        verifiedAt: null,
        declineCode: null,
        sessionCipher,
        sessionExpiresAt,
        lastSyncedAt: now,
      };
    }
    case "IN_REVIEW":
      return {
        ...consent,
        status: "IN_REVIEW",
        tier: null,
        verifiedAt: null,
        declineCode: null,
        sessionCipher: null,
        sessionExpiresAt: null,
        lastSyncedAt: now,
      };
    case "DECLINED":
      return {
        ...consent,
        status: "DECLINED",
        tier: null,
        verifiedAt: null,
        declineCode: isPajKycDeclineCode(result.declineCode)
          ? result.declineCode
          : row.declineCode,
        sessionCipher: null,
        sessionExpiresAt: null,
        lastSyncedAt: now,
      };
  }
}

async function applyResult(
  row: PajKycVerification,
  result: PajKycSession,
  options: ApplyOptions = {}
): Promise<PajKycVerification> {
  return prisma.pajKycVerification.update({
    where: { id: row.id },
    data: applyData(row, result, options),
  });
}

function mapUpstreamError(
  err: PajApiError,
  context: "start" | "verify" | "resend" | "sync" | "link"
): PajKycError {
  // Log only the HTTP status: request bodies/responses on these endpoints
  // may relate to the person's BVN/NIN or OTP and must never be logged.
  console.warn(`[paj/kyc] ${context} upstream request failed`, { status: err.status });

  switch (err.status) {
    case 403:
      return new PajKycError(
        "Identity verification isn't enabled for this account yet. Please contact support.",
        403,
        "KYC_NOT_ENABLED"
      );
    case 409:
      return new PajKycError(
        "These details are already linked to a different verification. Contact support if you need help.",
        409,
        "KYC_ALREADY_LINKED"
      );
    case 429:
      return new PajKycError(
        "Too many verification attempts right now. Please try again later.",
        429,
        "KYC_RATE_LIMITED"
      );
    case 400:
      if (context === "verify") {
        return new PajKycError(
          "That code didn't match. Check the code and try again.",
          400,
          "KYC_INVALID_OTP"
        );
      }
      if (context === "resend") {
        return new PajKycError(
          "That verification session expired. Start a new verification.",
          400,
          "KYC_SESSION_EXPIRED"
        );
      }
      if (context === "link") {
        return new PajKycError(
          "We couldn't open the phone-number change page. Please try again.",
          400,
          "KYC_LINK_INVALID"
        );
      }
      return new PajKycError(
        "We couldn't start verification with those details. Check the BVN/NIN and try again.",
        400,
        "KYC_INVALID_INPUT"
      );
    case 404:
      return new PajKycError(
        "That verification session expired. Start a new verification.",
        404,
        "KYC_SESSION_EXPIRED"
      );
    default:
      return new PajKycError(
        "The verification service is unavailable right now. Please try again.",
        502,
        "KYC_UPSTREAM_ERROR"
      );
  }
}

export async function getPajKycView(userId: string): Promise<PajKycView> {
  const row = await prisma.pajKycVerification.findUnique({ where: { userId } });
  return toPajKycView(row);
}

/**
 * Starts a Paj KYC session. Callers must pass the BVN/NIN from the request
 * directly; this function never persists or logs it.
 */
export async function startPajKycVerification(input: {
  userId: string;
  idType: PajKycIdType;
  idNumber: string;
  consent: boolean;
}): Promise<PajKycView> {
  if (!okIdType(input.idType) || !PAJ_KYC_ID_NUMBER_RE.test(input.idNumber.trim())) {
    throw new PajKycError(
      "Enter a valid 11-digit BVN or NIN.",
      400,
      "KYC_INVALID_INPUT"
    );
  }
  if (input.consent !== true) {
    throw new PajKycError(
      "Consent is required to verify your identity with Paj Cash.",
      400,
      "KYC_CONSENT_REQUIRED"
    );
  }
  if (!isPajConfigured()) {
    throw new PajKycError(
      "Bank verification isn't available right now.",
      503,
      "NOT_CONFIGURED"
    );
  }

  const row = await ensureKycRow(input.userId);
  if (row.status === "VERIFIED") {
    return toPajKycView(row);
  }
  // Don't create a duplicate Paj session (and burn the daily session limit)
  // while a code is still live or a manual review is pending.
  if (activeSession(row) || row.status === "IN_REVIEW") {
    return toPajKycView(row);
  }

  // Record consent before sending the ID number to Paj, and clear any stale
  // expired session metadata.
  const consented = await prisma.pajKycVerification.update({
    where: { id: row.id },
    data: {
      consentVersion: PAJ_KYC_CONSENT_VERSION,
      consentAcceptedAt: new Date(),
      ...(row.sessionCipher || row.sessionExpiresAt
        ? { sessionCipher: null, sessionExpiresAt: null }
        : {}),
    },
  });

  await ensurePajWebhookRegistered();

  let result: PajKycSession;
  try {
    result = await createPajKycSession({
      externalUserId: consented.externalUserId,
      idNumber: input.idNumber.trim(),
      idType: input.idType,
      country: "NG",
    });
  } catch (err) {
    if (err instanceof PajApiError) throw mapUpstreamError(err, "start");
    throw err;
  }

  const updated = await applyResult(consented, result, { consentAccepted: true });
  return toPajKycView(updated);
}

export interface PajKycPhoneChangeLink {
  url: string;
  expiresAt: string;
}

/**
 * Creates a Paj Compliance hosted verification link so a user can finish KYC
 * with a different Nigerian phone number when they no longer have access to
 * the phone on their BVN/NIN record. The direct session API always sends the
 * code to the phone on the ID's record and accepts no phone override; Paj's
 * hosted page handles the alternate number (plus name/DOB confirmation).
 *
 * The returned URL is single-use and sensitive: never log or persist it.
 */
export async function createPajKycPhoneChangeLink(input: {
  userId: string;
  returnTo?: string | null;
}): Promise<PajKycPhoneChangeLink> {
  if (!isPajConfigured()) {
    throw new PajKycError(
      "Bank verification isn't available right now.",
      503,
      "NOT_CONFIGURED"
    );
  }

  const callbackUrl = buildPajKycCallbackUrl(
    getEnv().NEXTAUTH_URL,
    input.returnTo
  );
  if (!callbackUrl) {
    throw new PajKycError(
      "Changing your phone number during verification is only available on the live site.",
      503,
      "KYC_LINK_UNAVAILABLE"
    );
  }

  const row = await ensureKycRow(input.userId);
  if (row.status === "VERIFIED") {
    throw new PajKycError(
      "Your identity is already verified.",
      409,
      "KYC_ALREADY_VERIFIED"
    );
  }

  await ensurePajWebhookRegistered();

  let link: PajKycLink;
  try {
    link = await createPajKycLink({
      externalUserId: row.externalUserId,
      callbackUrl,
    });
  } catch (err) {
    if (err instanceof PajApiError) throw mapUpstreamError(err, "link");
    throw err;
  }

  if (!link || typeof link.url !== "string" || !link.url) {
    throw new PajKycError(
      "We couldn't open the phone-number change page. Please try again.",
      502,
      "KYC_LINK_FAILED"
    );
  }

  return { url: link.url, expiresAt: link.expiresAt };
}

export async function verifyPajKycOtp(
  userId: string,
  otp: string
): Promise<PajKycView> {
  if (!PAJ_KYC_OTP_RE.test(otp)) {
    throw new PajKycError("Enter the code sent to your phone.", 400, "KYC_INVALID_OTP");
  }

  const row = await prisma.pajKycVerification.findUnique({ where: { userId } });
  if (!row) {
    throw new PajKycError(
      "Start a new verification to continue.",
      409,
      "KYC_NO_ACTIVE_SESSION"
    );
  }

  const active = activeSession(row);
  if (!active) {
    if (row.sessionCipher || row.sessionExpiresAt) {
      await prisma.pajKycVerification.update({
        where: { id: row.id },
        data: { sessionCipher: null, sessionExpiresAt: null },
      });
    }
    throw new PajKycError(
      "That verification code expired. Start a new verification.",
      409,
      "KYC_SESSION_EXPIRED"
    );
  }

  let result: PajKycSession;
  try {
    result = await submitPajKycOtp(active.session.sessionId, otp);
  } catch (err) {
    if (err instanceof PajApiError) {
      if (err.status === 404) {
        await prisma.pajKycVerification.update({
          where: { id: row.id },
          data: { sessionCipher: null, sessionExpiresAt: null },
        });
      }
      throw mapUpstreamError(err, "verify");
    }
    throw err;
  }

  // If Paj returns OTP_SENT without repeating session fields, keep the
  // existing sealed session rather than dropping it.
  if (result.status === "OTP_SENT" && !result.sessionId) {
    result = {
      ...result,
      sessionId: active.session.sessionId,
      maskedPhone: result.maskedPhone ?? active.session.maskedPhone ?? undefined,
      expiresAt: result.expiresAt ?? active.expiresAt.toISOString(),
    };
  }

  const updated = await applyResult(row, result);
  return toPajKycView(updated);
}

export async function resendPajKycOtp(userId: string): Promise<PajKycView> {
  const row = await prisma.pajKycVerification.findUnique({ where: { userId } });
  if (!row) {
    throw new PajKycError(
      "Start a new verification to continue.",
      409,
      "KYC_NO_ACTIVE_SESSION"
    );
  }

  const active = activeSession(row);
  if (!active) {
    if (row.sessionCipher || row.sessionExpiresAt) {
      await prisma.pajKycVerification.update({
        where: { id: row.id },
        data: { sessionCipher: null, sessionExpiresAt: null },
      });
    }
    throw new PajKycError(
      "That verification code expired. Start a new verification.",
      409,
      "KYC_SESSION_EXPIRED"
    );
  }

  let result: PajKycSession;
  try {
    result = await requestPajKycOtpResend(active.session.sessionId);
  } catch (err) {
    if (err instanceof PajApiError) {
      if (err.status === 400 || err.status === 404) {
        await prisma.pajKycVerification.update({
          where: { id: row.id },
          data: { sessionCipher: null, sessionExpiresAt: null },
        });
      }
      throw mapUpstreamError(err, "resend");
    }
    throw err;
  }

  if (result.status === "OTP_SENT" && !result.sessionId) {
    result = {
      ...result,
      sessionId: active.session.sessionId,
      maskedPhone: result.maskedPhone ?? active.session.maskedPhone ?? undefined,
      expiresAt: result.expiresAt ?? active.expiresAt.toISOString(),
    };
  }

  const updated = await applyResult(row, result);
  return toPajKycView(updated);
}

/** Reads the live status from Paj (falls back to local when no row exists). */
export async function syncPajKycFromPaj(userId: string): Promise<PajKycView> {
  const row = await prisma.pajKycVerification.findUnique({ where: { userId } });
  if (!row) return toPajKycView(null);
  if (!isPajConfigured()) return toPajKycView(row);

  let customer;
  try {
    customer = await getPajKycCustomer(row.externalUserId);
  } catch (err) {
    if (err instanceof PajApiError) throw mapUpstreamError(err, "sync");
    throw err;
  }
  if (!customer) {
    return toPajKycView(row);
  }

  const updated = await applyResult(row, {
    status: customer.status,
    externalUserId: customer.externalUserId,
    tier: customer.tier,
    declineCode: customer.declineCode,
  });
  return toPajKycView(updated);
}

/**
 * Returns the user's stored externalUserId only when Paj KYC is VERIFIED.
 * Used by onramp order creation before calling Paj.
 */
export async function getVerifiedPajExternalUserId(
  userId: string
): Promise<string | null> {
  const row = await prisma.pajKycVerification.findUnique({
    where: { userId },
    select: { status: true, externalUserId: true },
  });
  if (!row || row.status !== "VERIFIED") return null;
  return row.externalUserId;
}

export interface PajKycWebhookApplyResult {
  matched: boolean;
  userId?: string;
  previousStatus?: PajKycStatus;
  status?: PajKycStatus;
  changed: boolean;
  ignoredReason?: string;
}

export async function applyPajKycWebhook(
  payload: PajKycWebhookPayload
): Promise<PajKycWebhookApplyResult> {
  if (typeof payload.externalUserId !== "string" || !payload.externalUserId) {
    return { matched: false, changed: false, ignoredReason: "Missing externalUserId." };
  }
  if (!isPajKycStatus(payload.status)) {
    return { matched: false, changed: false, ignoredReason: "Unknown KYC status." };
  }

  const row = await prisma.pajKycVerification.findUnique({
    where: { externalUserId: payload.externalUserId },
  });
  if (!row) {
    return {
      matched: false,
      changed: false,
      ignoredReason: "No local user matches this externalUserId.",
    };
  }

  // Verification is terminal locally: a late/out-of-order OTP_SENT or
  // IN_REVIEW delivery must never revoke a verified customer. Status can still
  // be reconciled authoritatively from GET /pub/v2/customers/{externalUserId}.
  if (row.status === "VERIFIED" && payload.status !== "VERIFIED") {
    return {
      matched: true,
      userId: row.userId,
      previousStatus: row.status,
      status: row.status,
      changed: false,
      ignoredReason: "Ignored stale downgrade for an already verified customer.",
    };
  }

  const result: PajKycSession = {
    status: payload.status,
    externalUserId: payload.externalUserId,
    tier: typeof payload.tier === "number" ? payload.tier : undefined,
  };

  // Terminal transitions must clear any pending session; OTP_SENT preserves
  // the existing sealed session (the webhook does not repeat session fields).
  const data = applyData(row, result);
  const changed =
    String(data.status) !== row.status ||
    (typeof payload.tier === "number" && payload.tier !== row.tier);

  if (!changed) {
    return {
      matched: true,
      userId: row.userId,
      previousStatus: row.status,
      status: row.status,
      changed: false,
    };
  }

  const updated = await prisma.pajKycVerification.update({
    where: { id: row.id },
    data,
  });
  return {
    matched: true,
    userId: updated.userId,
    previousStatus: row.status,
    status: updated.status,
    changed: true,
  };
}

function okIdType(value: unknown): value is PajKycIdType {
  return value === "BVN" || value === "NIN";
}
