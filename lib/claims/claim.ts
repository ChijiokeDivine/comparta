// lib/claims/claim.ts
//
// Recipient-facing claim operations: public state lookup, link-signature
// payout, email-OTP verification + attester-signed payout.
//
// Both payout paths are submitted by the Comparta relayer so the recipient
// never needs a wallet balance or gas on Arc. The relayer can't redirect
// funds: link payouts carry an EIP-712 signature from the ephemeral link key
// bound to `recipient`, and email payouts carry an EIP-712 signature from
// the attester bound to `recipient` and a short deadline.

import { getAddress, isAddress, isHexString } from "ethers";

import { prisma } from "@/lib/db/prisma";
import { toDecimalString } from "@/lib/circle/amount";
import { issueOtp, verifyOtp } from "@/lib/otp/service";
import { sendClaimOtpEmail } from "@/lib/notifications/notify";
import type { Claim, ClaimMethod } from "@/app/generated/prisma/client";
import {
  relayClaimTransaction,
  readOnchainClaim,
  getClaimDomain,
  getClaimChainId,
  getClaimContractAddress,
  getAttesterWallet,
  assertAttesterMatchesOnchain,
  type OnchainClaimStatus,
} from "./contract";
import {
  computeEmailHash,
  emailClaimTypedValue,
  isValidEmail,
  normalizeEmail,
  recoverLinkClaimSigner,
} from "./ids";
import {
  isSelfClaim,
  markClaimClaimed,
  reconcileClaimWithChain,
} from "./lifecycle";
import { mintClaimEmailToken, verifyClaimEmailToken } from "./tokens";
import { ClaimError } from "./errors";

export type PublicClaimPhase =
  | "PENDING"
  | "ACTIVE"
  | "EXPIRED"
  | "CLAIMED"
  | "RECLAIMED"
  | "FAILED";

export interface PublicClaimView {
  claimId: string;
  phase: PublicClaimPhase;
  /** Decimal USDC, 6-decimal precision. */
  amount: string;
  orgName: string;
  createdAt: string;
  expiresAt: string;
  memo: string | null;
  chainId: number;
  contractAddress: string;
  /** Public on-chain link key address so the browser can validate the fragment key locally. */
  linkKeyAddress: string;
  /** True when the claim can still be settled right now. */
  claimable: boolean;
  /** True when this claim accepted an email commitment (email OTP path available). */
  allowEmail: boolean;
  claimMethod: ClaimMethod | null;
  claimedByAddress: string | null;
  claimedAt: string | null;
  reclaimedAt: string | null;
}

type ClaimWithOrg = Claim & { organization: { legalName: string } };

const ORG_INCLUDE = { organization: { select: { legalName: true } } } as const;

function phaseFromChain(
  onchainStatus: OnchainClaimStatus,
  expiresAtMs: number,
  nowMs: number
): PublicClaimPhase {
  if (onchainStatus === "CLAIMED") return "CLAIMED";
  if (onchainStatus === "RECLAIMED") return "RECLAIMED";
  if (onchainStatus === "ACTIVE") return nowMs >= expiresAtMs ? "EXPIRED" : "ACTIVE";
  return "PENDING";
}

function toPublicView(claim: ClaimWithOrg, onchain: OnchainClaimLike | null): PublicClaimView {
  const now = Date.now();
  const phase: PublicClaimPhase = onchain && onchain.status !== "NONE"
    ? phaseFromChain(onchain.status, onchain.expiresAt * 1000, now)
    : claim.status === "FAILED"
      ? "FAILED"
      : claim.status === "CLAIMED"
        ? "CLAIMED"
        : claim.status === "RECLAIMED"
          ? "RECLAIMED"
          : claim.status === "ACTIVE" && now >= claim.expiresAt.getTime()
            ? "EXPIRED"
            : claim.status === "ACTIVE"
              ? "ACTIVE"
              : "PENDING";

  return {
    claimId: claim.claimId,
    phase,
    amount: toDecimalString(claim.amount),
    orgName: claim.organization.legalName,
    createdAt: claim.createdAt.toISOString(),
    expiresAt: claim.expiresAt.toISOString(),
    memo: claim.memo,
    chainId: getClaimChainId(),
    contractAddress: claim.contractAddress ?? getClaimContractAddress(),
    linkKeyAddress: claim.linkKeyAddress,
    claimable: phase === "ACTIVE",
    allowEmail: claim.emailHash !== "0x" + "0".repeat(64),
    claimMethod: claim.claimMethod,
    claimedByAddress: claim.claimedByAddress,
    claimedAt: claim.claimedAt ? claim.claimedAt.toISOString() : null,
    reclaimedAt: claim.reclaimedAt ? claim.reclaimedAt.toISOString() : null,
  };
}

interface OnchainClaimLike {
  status: OnchainClaimStatus;
  expiresAt: number;
  amount: bigint;
  sender: string;
  emailHash: string;
}

function normalizeClaimId(claimId: string): string {
  return claimId.trim().toLowerCase();
}

/**
 * Public claim state for the /claim/[claimId] page. Reconciles local state
 * with the chain when they disagree (e.g. the claim was already settled by
 * someone else, or expired and reclaimed). Returns null for unknown ids.
 */
export async function getPublicClaimView(
  rawClaimId: string
): Promise<PublicClaimView | null> {
  const claimId = normalizeClaimId(rawClaimId);
  if (!/^0x[0-9a-f]{64}$/.test(claimId)) return null;

  let claim = await prisma.claim.findUnique({
    where: { claimId },
    include: ORG_INCLUDE,
  });
  if (!claim) return null;

  let onchain: OnchainClaimLike | null = null;
  try {
    onchain = await readOnchainClaim(claimId);
  } catch (err) {
    // RPC hiccup: fall back to local state so the page still renders.
    console.error(`[claims] public view chain read failed for ${claimId}`, err);
    return toPublicView(claim, null);
  }

  const needsSync =
    (onchain.status === "NONE" && claim.status !== "PENDING" && claim.status !== "FAILED") ||
    (onchain.status === "ACTIVE" &&
      (claim.status !== "ACTIVE" ||
        claim.expiresAt.getTime() !== onchain.expiresAt * 1000)) ||
    (onchain.status === "CLAIMED" &&
      (claim.status !== "CLAIMED" ||
        (isSelfClaim(claim) && !claim.ledgerCreditedAt))) ||
    (onchain.status === "RECLAIMED" &&
      (claim.status !== "RECLAIMED" || !claim.ledgerCreditedAt));

  if (needsSync) {
    try {
      await reconcileClaimWithChain(claim);
      claim =
        (await prisma.claim.findUnique({
          where: { claimId },
          include: ORG_INCLUDE,
        })) ?? claim;
    } catch (err) {
      console.error(`[claims] reconcile failed for ${claimId}`, err);
    }
  }

  return toPublicView(claim, onchain);
}

/**
 * Loads a claim that is currently settleable. Throws precise ClaimErrors for
 * missing / pending / already-settled / expired states so routes can map them.
 */
export async function loadSettleableClaim(rawClaimId: string): Promise<{
  claim: ClaimWithOrg;
  onchain: OnchainClaimLike;
}> {
  const claimId = normalizeClaimId(rawClaimId);
  if (!/^0x[0-9a-f]{64}$/.test(claimId)) {
    throw new ClaimError("Invalid claim id.", "INVALID_INPUT");
  }
  let claim = await prisma.claim.findUnique({
    where: { claimId },
    include: ORG_INCLUDE,
  });
  if (!claim) throw new ClaimError("This claim link isn't valid.", "NOT_FOUND");

  const onchain = await readOnchainClaim(claimId);

  if (onchain.status === "NONE") {
    if (claim.status === "FAILED") {
      throw new ClaimError("This claim was never funded.", "NOT_FOUND");
    }
    throw new ClaimError(
      "This claim is still confirming on-chain. Check back in a moment.",
      "NOT_ACTIVE"
    );
  }

  if (onchain.status === "CLAIMED") {
    if (claim.status !== "CLAIMED") {
      await reconcileClaimWithChain(claim).catch(() => {});
    }
    throw new ClaimError("This claim has already been claimed.", "ALREADY_CLAIMED");
  }

  if (onchain.status === "RECLAIMED") {
    if (claim.status !== "RECLAIMED" || !claim.ledgerCreditedAt) {
      await reconcileClaimWithChain(claim).catch(() => {});
    }
    throw new ClaimError(
      "This claim expired and was returned to the sender.",
      "ALREADY_RECLAIMED"
    );
  }

  // onchain ACTIVE
  if (Date.now() >= onchain.expiresAt * 1000) {
    throw new ClaimError(
      "This claim has expired. The sender can reclaim the funds.",
      "EXPIRED"
    );
  }

  if (
    claim.status !== "ACTIVE" ||
    claim.expiresAt.getTime() !== onchain.expiresAt * 1000
  ) {
    try {
      await reconcileClaimWithChain(claim);
      claim =
        (await prisma.claim.findUnique({
          where: { claimId },
          include: ORG_INCLUDE,
        })) ?? claim;
    } catch (err) {
      console.error(`[claims] could not activate claim ${claimId} before settlement`, err);
    }
  }

  if (claim.status !== "ACTIVE") {
    throw new ClaimError(
      "This claim is still being confirmed. Try again in a moment.",
      "NOT_ACTIVE"
    );
  }

  return { claim, onchain };
}

export interface ClaimSettlementResult {
  claimId: string;
  method: ClaimMethod;
  recipient: string;
  txHash: string | null;
  claimedAt: string;
}

async function settleAndMark(input: {
  claim: Claim;
  method: ClaimMethod;
  recipient: string;
  relay: () => Promise<{ txHash: string }>;
}): Promise<ClaimSettlementResult> {
  const { claim, method, recipient } = input;
  try {
    const { txHash } = await input.relay();
    const updated = await markClaimClaimed(claim.claimId, {
      method,
      recipient,
      txHash,
    });
    return {
      claimId: claim.claimId,
      method,
      recipient,
      txHash,
      claimedAt: (updated.claimedAt ?? new Date()).toISOString(),
    };
  } catch (err) {
    // The transaction may have landed even though the RPC call errored
    // (timeout, dropped response). Chain is the source of truth.
    const after = await readOnchainClaim(claim.claimId).catch(() => null);
    if (after?.status === "CLAIMED") {
      const updated = await markClaimClaimed(claim.claimId, {
        method,
        recipient,
        txHash: null,
      });
      return {
        claimId: claim.claimId,
        method,
        recipient,
        txHash: null,
        claimedAt: (updated.claimedAt ?? new Date()).toISOString(),
      };
    }
    if (after?.status === "RECLAIMED") {
      await reconcileClaimWithChain(claim).catch(() => {});
      throw new ClaimError(
        "This claim expired and was returned to the sender.",
        "ALREADY_RECLAIMED"
      );
    }
    if (after?.status === "ACTIVE" && Date.now() >= after.expiresAt * 1000) {
      throw new ClaimError(
        "This claim has expired. The sender can reclaim the funds.",
        "EXPIRED"
      );
    }
    if (after?.status === "ACTIVE" && err instanceof ClaimError) {
      // Claim is still open — surface the relayer error as-is.
      throw err;
    }
    if (err instanceof ClaimError && err.code !== "PROVIDER_ERROR") throw err;
    console.error(`[claims] settlement failed for ${claim.claimId}`, err);
    throw new ClaimError(
      "The payout could not be submitted. Nothing was marked claimed — please try again.",
      "PROVIDER_ERROR",
      err
    );
  }
}

function validateRecipient(raw: unknown): string {
  if (typeof raw !== "string" || !isAddress(raw.trim())) {
    throw new ClaimError("Enter a valid payout wallet address.", "INVALID_RECIPIENT");
  }
  const recipient = getAddress(raw.trim());
  if (recipient === "0x0000000000000000000000000000000000000000") {
    throw new ClaimError("Enter a valid payout wallet address.", "INVALID_RECIPIENT");
  }
  return recipient;
}

function validateSignatureBytes(raw: unknown): string {
  if (
    typeof raw !== "string" ||
    !isHexString(raw) ||
    (raw.length !== 132 && raw.length !== 130)
  ) {
    throw new ClaimError("Invalid claim signature.", "INVALID_SIGNATURE");
  }
  return raw;
}

// ── Link path ────────────────────────────────────────────────────────────

/**
 * Settles a claim using the ephemeral link key. The recipient's browser signs
 * LinkClaim(claimId, recipient) with the private key from the URL fragment;
 * we verify it recovers the claim's on-chain link key before relaying.
 */
export async function claimWithLink(input: {
  claimId: string;
  recipient: string;
  signature: string;
}): Promise<ClaimSettlementResult> {
  const recipient = validateRecipient(input.recipient);
  const signature = validateSignatureBytes(input.signature);
  const { claim } = await loadSettleableClaim(input.claimId);

  const domain = getClaimDomain(claim.contractAddress ?? getClaimContractAddress());
  const signer = recoverLinkClaimSigner({
    domain,
    claimId: claim.claimId,
    recipient,
    signature,
  });
  if (!signer || signer.toLowerCase() !== claim.linkKeyAddress.toLowerCase()) {
    throw new ClaimError(
      "This claim link isn't valid for that wallet. Re-open the original link and try again.",
      "INVALID_SIGNATURE"
    );
  }

  return settleAndMark({
    claim,
    method: "LINK",
    recipient,
    relay: () =>
      relayClaimTransaction((contract) =>
        contract.claimWithLink(claim.claimId, recipient, signature)
      ),
  });
}

// ── Email OTP path ───────────────────────────────────────────────────────

function assertEmailMatchesClaim(claim: Claim, rawEmail: string): string {
  if (!isValidEmail(rawEmail)) {
    throw new ClaimError("Enter a valid email address.", "INVALID_EMAIL");
  }
  const email = normalizeEmail(rawEmail);
  const hash = computeEmailHash(email, claim.emailSalt);
  if (hash.toLowerCase() !== claim.emailHash.toLowerCase()) {
    throw new ClaimError(
      "That email doesn't match the one this transfer was sent to.",
      "INVALID_EMAIL"
    );
  }
  return email;
}

/**
 * Sends a 6-digit CLAIM_EMAIL OTP to the email address the sender used.
 * Only works for the matching email and while the claim is settleable.
 */
export async function requestClaimOtp(input: {
  claimId: string;
  email: string;
}): Promise<{ delivered: boolean; expiresInSeconds: number }> {
  const { claim } = await loadSettleableClaim(input.claimId);
  const email = assertEmailMatchesClaim(claim, input.email);

  const issued = await issueOtp(email, "CLAIM_EMAIL");
  if (!issued.ok || !issued.code) {
    if (issued.error === "RATE_LIMITED" || issued.error === "COOLDOWN") {
      throw new ClaimError(
        `Too many codes requested. Try again in ${issued.retryAfterSeconds ?? 60} seconds.`,
        "RATE_LIMITED"
      );
    }
    throw new ClaimError(
      "Couldn't send a verification code right now. Please try again.",
      "PROVIDER_ERROR"
    );
  }

  const delivered = await sendClaimOtpEmail({
    recipientEmail: email,
    code: issued.code,
    orgLegalName: claim.organization.legalName,
    amount: toDecimalString(claim.amount),
  });

  return { delivered, expiresInSeconds: 15 * 60 };
}

/**
 * Verifies a CLAIM_EMAIL OTP and returns a short-lived token scoped to this
 * claim + email. The token is what authorizes the attester to sign.
 */
export async function verifyClaimOtpAndMintToken(input: {
  claimId: string;
  email: string;
  code: string;
}): Promise<{ token: string; expiresAt: string }> {
  const { claim } = await loadSettleableClaim(input.claimId);
  const email = assertEmailMatchesClaim(claim, input.email);

  const result = await verifyOtp(email, "CLAIM_EMAIL", input.code);
  if (!result.ok) {
    switch (result.reason) {
      case "INVALID":
        throw new ClaimError(
          "That code doesn't match. Check the 6 digits and try again.",
          "INVALID_CODE"
        );
      case "EXPIRED":
        throw new ClaimError("That code has expired. Request a new one.", "INVALID_CODE");
      case "ALREADY_USED":
        throw new ClaimError(
          "That code was already used. Request a new one.",
          "INVALID_CODE"
        );
      case "MAX_ATTEMPTS":
        throw new ClaimError(
          "Too many incorrect attempts. Request a new code.",
          "INVALID_CODE"
        );
      default:
        throw new ClaimError(
          "Couldn't verify the code right now. Please try again.",
          "PROVIDER_ERROR"
        );
    }
  }

  const { token, expiresAt } = mintClaimEmailToken({
    claimId: claim.claimId,
    email,
  });
  return { token, expiresAt: expiresAt.toISOString() };
}

/**
 * Settles a claim after email ownership was proven. Requires a token from
 * verifyClaimOtpAndMintToken; signs EmailClaim with the on-chain attester and
 * relays claimWithEmail to the recipient's chosen payout address.
 */
export async function claimWithEmail(input: {
  claimId: string;
  token: string;
  recipient: string;
}): Promise<ClaimSettlementResult> {
  const recipient = validateRecipient(input.recipient);

  const verified = verifyClaimEmailToken(input.token);
  if (!verified) {
    throw new ClaimError(
      "Email verification expired or is invalid. Verify your email again.",
      "INVALID_TOKEN"
    );
  }
  if (verified.claimId !== normalizeClaimId(input.claimId)) {
    throw new ClaimError(
      "Email verification doesn't match this claim. Verify your email again.",
      "INVALID_TOKEN"
    );
  }

  const { claim, onchain } = await loadSettleableClaim(input.claimId);

  // Re-check the email commitment against on-chain data.
  if (onchain.emailHash === "0x" + "0".repeat(64)) {
    throw new ClaimError("This claim can't be claimed by email.", "INVALID_INPUT");
  }
  if (computeEmailHash(verified.email, claim.emailSalt).toLowerCase() !== onchain.emailHash.toLowerCase()) {
    throw new ClaimError(
      "Email verification doesn't match this claim. Verify your email again.",
      "INVALID_TOKEN"
    );
  }

  const attester = getAttesterWallet();
  await assertAttesterMatchesOnchain(attester.address);

  // Short deadline: the signature is useless after 15 minutes and must never
  // outlive the claim itself.
  const nowSec = Math.floor(Date.now() / 1000);
  const deadline = Math.min(nowSec + 15 * 60, Math.floor(onchain.expiresAt) - 1);
  if (deadline <= nowSec) {
    throw new ClaimError("This claim has expired.", "EXPIRED");
  }

  const domain = getClaimDomain(claim.contractAddress ?? getClaimContractAddress());
  const value = emailClaimTypedValue({
    claimId: claim.claimId,
    emailHash: claim.emailHash,
    recipient,
    deadline,
  });
  const signature = await attester.signTypedData(domain, {
    EmailClaim: [
      { name: "claimId", type: "bytes32" },
      { name: "emailHash", type: "bytes32" },
      { name: "recipient", type: "address" },
      { name: "deadline", type: "uint256" },
    ],
  }, value);

  return settleAndMark({
    claim,
    method: "EMAIL",
    recipient,
    relay: () =>
      relayClaimTransaction((contract) =>
        contract.claimWithEmail(claim.claimId, recipient, value.deadline, signature)
      ),
  });
}
