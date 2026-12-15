// lib/paj/kycTypes.ts
//
// Client-safe KYC types/constants shared by the Paj KYC service, API routes
// and UI. No server/env imports here.

export type PajKycIdType = "BVN" | "NIN";

export type PajKycDeclineCode =
  | "ID_NOT_VERIFIED"
  | "ATTEMPTS_EXCEEDED"
  | "ALREADY_LINKED";

export type PajKycStatus =
  | "UNVERIFIED"
  | "OTP_SENT"
  | "IN_REVIEW"
  | "VERIFIED"
  | "DECLINED";

/** Version stamped on the recorded consent when starting a session. */
export const PAJ_KYC_CONSENT_VERSION = "2026-12-15";

/** Client-facing verification state. Never includes BVN/NIN, OTP or bio. */
export interface PajKycView {
  status: PajKycStatus;
  tier: number | null;
  verifiedAt: string | null;
  declineCode: PajKycDeclineCode | null;
  /** Only returned while an OTP is pending and the session is unexpired. */
  maskedPhone: string | null;
  /** ISO timestamp; null unless an OTP session is pending. */
  sessionExpiresAt: string | null;
  /** True when status is OTP_SENT and the stored session has not expired. */
  sessionActive: boolean;
}
