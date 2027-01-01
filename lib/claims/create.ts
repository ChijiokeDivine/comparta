// lib/claims/create.ts
//
// Sends USDC to an email address by escrowing it in CompartaClaim.
//
//   1. Validate the email, amount, bucket and balances (fast-fail).
//   2. Derive a deterministic salt from the request's Idempotency-Key so one
//      logical send maps to exactly one on-chain claimId.
//   3. Org Circle wallet: USDC.approve(claimContract, amount), then
//      claimContract.createClaim(salt, amount, linkKey, emailHash).
//   4. Only after the claim is confirmed on-chain: debit the source bucket
//      (referenceType CLAIM), write the wallet OUT row, and email the
//      recipient the claim link (ephemeral private key in the URL fragment).
//
// Failure posture:
//   - A definite Circle rejection marks the row FAILED (no funds moved) and
//     the caller may retry with the same Idempotency-Key.
//   - An ambiguous outcome (timeout / network error / claim tx pending) leaves
//     the row PENDING and the bucket untouched; lib/claims/reconciler.ts
//     resolves it against getClaim(claimId) — activating + debiting if the
//     claim landed, or failing it after a grace period if it never did.

import { prisma } from "@/lib/db/prisma";
import { getBalance } from "@/lib/ledger/engine";
import { toDecimalString, toSmallestUnit } from "@/lib/circle/amount";
import { getUsdcBalance } from "@/lib/circle/wallets";
import { getNetworkProfile } from "@/lib/config/network";
import { getAppNetwork } from "@/lib/env";
import { sendClaimEmail } from "@/lib/notifications/notify";
import type { Claim } from "@/app/generated/prisma/client";
import {
  CLAIM_DURATION_SECONDS,
  ClaimTxError,
  claimInterface,
  erc20ApproveInterface,
  executeCircleContractCall,
  getClaimContractAddress,
  getClaimTokenAddress,
  readOnchainClaim,
} from "./contract";
import {
  computeClaimId,
  computeEmailHash,
  deriveClaimSalt,
  generateLinkKey,
  isValidEmail,
  normalizeEmail,
  randomBytes32,
} from "./ids";
import { activateClaimRow, reconcileClaimWithChain } from "./lifecycle";
import { ClaimError } from "./errors";

/** How long a PENDING row is treated as "another request is confirming it". */
const IN_FLIGHT_GRACE_MS = 2 * 60 * 1000;
/** How long a PENDING row with no on-chain claim is considered worth waiting for. */
export const PENDING_FAIL_AFTER_MS = 15 * 60 * 1000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface CreateEmailClaimInput {
  orgId: string;
  userId: string;
  fromLedgerAccountId: string;
  recipientEmail: string;
  /** Decimal USDC string, max 6 decimals. */
  amount: string;
  memo?: string;
  /** Raw client Idempotency-Key header value (already reserved by the route). */
  idempotencyKey: string;
  /** Public app origin, e.g. https://comparta.xyz (no trailing slash). */
  appUrl: string;
}

export interface ClaimSummary {
  id: string;
  claimId: string;
  recipientEmail: string;
  amount: string;
  status: string;
  expiresAt: string;
  createdAt: string;
  memo: string | null;
  createTxHash: string | null;
}

export interface CreateEmailClaimResult {
  claim: ClaimSummary;
  /** False when the recipient email could not be sent (they can still verify by email on the claim page). */
  emailSent: boolean;
  /** Base claim page URL (never contains the link private key). */
  claimUrl: string;
}

function claimPath(claimId: string): string {
  return `/claim/${claimId}`;
}

function toSummary(claim: Claim): ClaimSummary {
  return {
    id: claim.id,
    claimId: claim.claimId,
    recipientEmail: claim.recipientEmail,
    amount: toDecimalString(claim.amount),
    status: claim.status,
    expiresAt: claim.expiresAt.toISOString(),
    createdAt: claim.createdAt.toISOString(),
    memo: claim.memo,
    createTxHash: claim.createTxHash,
  };
}

/**
 * Sends the follow-up email for a claim that was activated outside the normal
 * request (after a timeout/crash). The ephemeral link private key is never
 * stored, so this email points at the claim page without a fragment and the
 * recipient claims via the email-OTP path.
 */
export async function sendClaimRecoveryEmail(
  claim: Claim,
  orgLegalName: string,
  appUrl: string
): Promise<boolean> {
  const sent = await sendClaimEmail({
    recipientEmail: claim.recipientEmail,
    orgLegalName,
    amount: toDecimalString(claim.amount),
    claimUrl: `${appUrl.replace(/\/$/, "")}${claimPath(claim.claimId)}`,
    expiresAt: claim.expiresAt,
    memo: claim.memo,
    includesLinkKey: false,
  });
  if (sent) await stampClaimEmailed(claim.id);
  return sent;
}

async function stampClaimEmailed(claimRowId: string): Promise<void> {
  await prisma.claim
    .updateMany({
      where: { id: claimRowId, emailedAt: null },
      data: { emailedAt: new Date() },
    })
    .catch((err) => {
      console.error(`[claims] could not stamp emailedAt for claim row ${claimRowId}`, err);
    });
}

/**
 * Creates (or resumes) the escrow for one email send. Idempotent per
 * (orgId, idempotencyKey) through the derived claim salt.
 */
export async function createEmailClaim(
  input: CreateEmailClaimInput
): Promise<CreateEmailClaimResult> {
  // ── 1. Validate input ──────────────────────────────────────────────
  if (!isValidEmail(input.recipientEmail)) {
    throw new ClaimError("Enter a valid email address.", "INVALID_EMAIL");
  }
  const recipientEmail = normalizeEmail(input.recipientEmail);

  let amount: bigint;
  try {
    amount = toSmallestUnit(input.amount);
  } catch {
    throw new ClaimError(
      `"${input.amount}" isn't a valid USDC amount. USDC supports at most 6 decimal places.`,
      "INVALID_AMOUNT"
    );
  }
  if (amount <= 0n) {
    throw new ClaimError("Amount must be greater than zero.", "INVALID_AMOUNT");
  }

  const memo = input.memo?.trim() ? input.memo.trim().slice(0, 500) : null;

  // ── 2. Resolve bucket + wallet ─────────────────────────────────────
  const bucket = await prisma.ledgerAccount.findFirst({
    where: { id: input.fromLedgerAccountId, orgId: input.orgId, archived: false },
    include: {
      wallet: true,
      organization: { select: { legalName: true } },
    },
  });
  if (!bucket) {
    throw new ClaimError("Source bucket not found.", "ACCOUNT_NOT_FOUND");
  }
  const wallet = bucket.wallet;
  if (!wallet) {
    throw new ClaimError("This bucket has no wallet attached.", "NO_WALLET");
  }
  const settlementChain = getNetworkProfile(getAppNetwork()).chain;
  if (wallet.chain !== settlementChain) {
    throw new ClaimError(
      "This bucket's wallet isn't on the active settlement network.",
      "INVALID_INPUT"
    );
  }

  const claimAddress = getClaimContractAddress();
  const tokenAddress = await getClaimTokenAddress();

  // ── 3. Deterministic ids ───────────────────────────────────────────
  const salt = deriveClaimSalt(input.orgId, input.idempotencyKey);
  const claimId = computeClaimId(wallet.arcAddress, salt);

  // ── 4. Fast-fail balances (authoritative checks are the ledger lock and
  //      the on-chain transferFrom) ────────────────────────────────────
  const ledgerBalance = await getBalance(bucket.id);
  if (ledgerBalance < amount) {
    throw new ClaimError(
      `Insufficient balance: this bucket has ${toDecimalString(ledgerBalance)} USDC available.`,
      "INSUFFICIENT_BALANCE"
    );
  }
  try {
    const onchain = toSmallestUnit(await getUsdcBalance(wallet.circleWalletId));
    if (onchain < amount) {
      throw new ClaimError(
        `Insufficient on-chain USDC in the org wallet: need ${toDecimalString(amount)}, have ${toDecimalString(onchain)}.`,
        "INSUFFICIENT_ONCHAIN"
      );
    }
  } catch (err) {
    if (err instanceof ClaimError) throw err;
    // A failed balance read must not block the send; Circle surfaces the real
    // error if funds are missing.
  }

  // ── 5. Existing claim for this idempotency key? ────────────────────
  let existing = await prisma.claim.findUnique({ where: { claimId } });

  // Duplicate-safety net: if a previous send to the same email + amount is
  // still PENDING under a different Idempotency-Key (e.g. the sender refreshed
  // after a timeout), don't start a second escrow that could double-pay.
  if (!existing) {
    const inFlight = await prisma.claim.findFirst({
      where: {
        orgId: input.orgId,
        walletId: wallet.id,
        recipientEmail,
        amount,
        status: "PENDING",
        createdAt: { gt: new Date(Date.now() - PENDING_FAIL_AFTER_MS) },
      },
      select: { claimId: true },
    });
    if (inFlight) {
      throw new ClaimError(
        "A transfer to this email with this amount is already being confirmed. Check your claims before sending again.",
        "ALREADY_IN_FLIGHT"
      );
    }
  }

  if (existing) {
    if (
      existing.status === "ACTIVE" ||
      existing.status === "CLAIMED" ||
      existing.status === "RECLAIMING" ||
      existing.status === "RECLAIMED"
    ) {
      // The original request already funded this claim. Never create a second
      // escrow and never resend the link (its private key isn't stored).
      return {
        claim: toSummary(existing),
        emailSent: Boolean(existing.emailedAt),
        claimUrl: `${input.appUrl.replace(/\/$/, "")}${claimPath(existing.claimId)}`,
      };
    }

    const recent =
      Date.now() - existing.updatedAt.getTime() < IN_FLIGHT_GRACE_MS;

    if (existing.status === "PENDING" && recent) {
      throw new ClaimError(
        "This claim is still being confirmed. Please wait a moment and check your claims.",
        "ALREADY_IN_FLIGHT"
      );
    }

    if (existing.status === "FAILED" || existing.status === "PENDING") {
      // Find out what actually happened on-chain before retrying.
      const onchain = await readOnchainClaim(claimId).catch(() => null);
      if (onchain && onchain.status !== "NONE") {
        const recovered = await reconcileClaimWithChain(existing);
        if (recovered.status === "ACTIVE") {
          const emailSent = await sendClaimRecoveryEmail(
            recovered,
            bucket.organization.legalName,
            input.appUrl
          );
          return {
            claim: toSummary(recovered),
            emailSent,
            claimUrl: `${input.appUrl.replace(/\/$/, "")}${claimPath(recovered.claimId)}`,
          };
        }
        return {
          claim: toSummary(recovered),
          emailSent: true,
          claimUrl: `${input.appUrl.replace(/\/$/, "")}${claimPath(recovered.claimId)}`,
        };
      }
      if (
        existing.status === "PENDING" &&
        Date.now() - existing.createdAt.getTime() < PENDING_FAIL_AFTER_MS
      ) {
        // Still inside the ambiguity window: a Circle timeout may yet land.
        throw new ClaimError(
          "This claim is still awaiting confirmation. Check your claims again shortly.",
          "ALREADY_IN_FLIGHT"
        );
      }
      // Confirmed absent on-chain — safe to retry with the same claimId.
      existing = await prisma.claim.update({
        where: { id: existing.id },
        data: { status: "FAILED" },
      });
    }
  }

  // ── 6. Prepare the (new or retried) row in PENDING before Circle ───
  const linkKey = generateLinkKey();
  const emailSalt = randomBytes32();
  const emailHash = computeEmailHash(recipientEmail, emailSalt);
  const estimatedExpiry = new Date(Date.now() + CLAIM_DURATION_SECONDS * 1000);

  let claim: Claim;
  if (existing) {
    claim = await prisma.claim.update({
      where: { id: existing.id },
      data: {
        status: "PENDING",
        salt,
        senderAddress: wallet.arcAddress,
        amount,
        recipientEmail,
        emailSalt,
        emailHash,
        linkKeyAddress: linkKey.address,
        memo,
        contractAddress: claimAddress,
        expiresAt: estimatedExpiry,
        claimMethod: null,
        claimedByAddress: null,
        claimTxHash: null,
        claimedAt: null,
        reclaimTxHash: null,
        reclaimedAt: null,
        emailedAt: null,
      },
    });
  } else {
    claim = await prisma.claim.create({
      data: {
        orgId: input.orgId,
        walletId: wallet.id,
        fromLedgerAccountId: bucket.id,
        createdByUserId: input.userId,
        claimId,
        salt,
        senderAddress: wallet.arcAddress,
        amount,
        recipientEmail,
        emailSalt,
        emailHash,
        linkKeyAddress: linkKey.address,
        memo,
        contractAddress: claimAddress,
        expiresAt: estimatedExpiry,
        status: "PENDING",
      },
    });
  }

  // ── 7. Submit approve + createClaim from the org Circle wallet ─────
  const attempt = claim.attempts + 1;
  claim = await prisma.claim.update({
    where: { id: claim.id },
    data: { attempts: attempt },
  });

  const markFailedIfPending = async () => {
    await prisma.claim
      .updateMany({
        where: { id: claim.id, status: "PENDING" },
        data: { status: "FAILED" },
      })
      .catch(() => {});
  };

  let approveTxId: string;
  try {
    const approveData = erc20ApproveInterface.encodeFunctionData("approve", [
      claimAddress,
      amount,
    ]);
    const approve = await executeCircleContractCall({
      walletId: wallet.circleWalletId,
      contractAddress: tokenAddress,
      callData: approveData,
      idempotencyKey: `claim:${claim.id}:${attempt}:approve`,
      refId: "claim-approve",
    });
    approveTxId = approve.circleTransactionId;
    claim = await prisma.claim.update({
      where: { id: claim.id },
      data: { approveTxHash: approve.txHash, circleApproveTxId: approveTxId },
    });
  } catch (err) {
    if (err instanceof ClaimTxError && !err.definite) {
      // Outcome unknown — keep PENDING for reconciliation.
      throw new ClaimError(
        "Your claim is being submitted and couldn't be confirmed yet. Check your claims list in a minute — don't send it again.",
        "PROVIDER_ERROR",
        err
      );
    }
    await markFailedIfPending();
    // Even a "definite" rejection gets one on-chain sanity check.
    const onchain = await readOnchainClaim(claimId).catch(() => null);
    if (!onchain || onchain.status === "NONE") {
      throw new ClaimError(
        "The claim could not be funded. Nothing left your wallet.",
        "PROVIDER_ERROR",
        err
      );
    }
    // Claim exists on-chain despite the error — fall through to activation.
  }

  let createTxHash: string | null = claim.createTxHash;
  let createCircleTxId: string | null = claim.circleCreateTxId;

  const alreadyOnchain = await readOnchainClaim(claimId).catch(() => null);
  if (!alreadyOnchain || alreadyOnchain.status === "NONE") {
    try {
      const createData = claimInterface.encodeFunctionData("createClaim", [
        salt,
        amount,
        linkKey.address,
        emailHash,
      ]);
      const created = await executeCircleContractCall({
        walletId: wallet.circleWalletId,
        contractAddress: claimAddress,
        callData: createData,
        idempotencyKey: `claim:${claim.id}:${attempt}:create`,
        refId: "claim-create",
      });
      createTxHash = created.txHash;
      createCircleTxId = created.circleTransactionId;
    } catch (err) {
      // Always check chain before deciding the claim never landed.
      const onchain = await readOnchainClaim(claimId).catch(() => null);
      if (!onchain || onchain.status === "NONE") {
        if (err instanceof ClaimTxError && !err.definite) {
          throw new ClaimError(
            "Your claim is being submitted and couldn't be confirmed yet. Check your claims list in a minute — don't send it again.",
            "PROVIDER_ERROR",
            err
          );
        }
        await markFailedIfPending();
        throw new ClaimError(
          "The claim could not be created. Nothing left your wallet.",
          "PROVIDER_ERROR",
          err
        );
      }
    }
  }

  // ── 8. Confirm on-chain and activate ───────────────────────────────
  let onchain = await readOnchainClaim(claimId);
  for (let i = 0; i < 6 && onchain.status === "NONE"; i++) {
    await sleep(1000);
    onchain = await readOnchainClaim(claimId);
  }
  if (onchain.status === "NONE") {
    // Submitted but not visible yet — leave PENDING for the reconciler.
    if (createTxHash) {
      await prisma.claim
        .updateMany({
          where: { id: claim.id },
          data: { createTxHash, circleCreateTxId: createCircleTxId },
        })
        .catch(() => {});
    }
    throw new ClaimError(
      "Your claim was submitted and is awaiting confirmation. Check your claims list shortly — don't send it again.",
      "PROVIDER_ERROR"
    );
  }

  let activated: Claim;
  if (onchain.status === "ACTIVE") {
    activated = await activateClaimRow(claim, onchain, {
      createTxHash,
      circleTransactionId: createCircleTxId,
      claimContractAddress: claimAddress,
    });
  } else {
    // Extremely unlikely this early, but handle a claim that is already
    // settled on-chain through the generic reconciler.
    activated = await reconcileClaimWithChain(claim);
  }

  // ── 9. Email the recipient the claim link (link key lives only in the
  //      URL fragment and is never stored) ───────────────────────────
  const baseUrl = input.appUrl.replace(/\/$/, "");
  const claimUrl = `${baseUrl}${claimPath(claimId)}`;
  const emailSent =
    activated.status === "ACTIVE"
      ? await sendClaimEmail({
          recipientEmail,
          orgLegalName: bucket.organization.legalName,
          amount: toDecimalString(amount),
          claimUrl: `${claimUrl}#${linkKey.privateKey}`,
          expiresAt: activated.expiresAt,
          memo,
          includesLinkKey: true,
        })
      : false;
  if (emailSent) await stampClaimEmailed(activated.id);

  return {
    claim: toSummary(activated),
    emailSent,
    claimUrl,
  };
}
