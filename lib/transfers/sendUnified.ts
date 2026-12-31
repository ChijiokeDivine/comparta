// lib/transfers/sendUnified.ts
//
// The Unified Balance counterpart to lib/transfers/send.ts's sendPayment().
// Kept as a SEPARATE function rather than folded into sendPayment(),
// because the two are shaped differently at the core:
//   - sendPayment() resolves toIdentifier (a Comparta username or contact)
//     via lib/identity/resolver.ts, and always settles on the wallet's own
//     chain (Arc). It's "pay someone in Comparta."
//   - sendUnifiedBalancePayment() (this file) takes a raw destination
//     address on a caller-chosen chain — there is no Comparta identity to
//     resolve, and no self-send check makes sense against an arbitrary
//     external address. It's "move funds out to any supported chain."
// Reusing sendPayment()'s body with a bunch of `if (destinationChain)`
// branches would have made the already-intricate idempotency dance in
// that file harder to read for both cases. This file instead COPIES that
// idempotency pattern (same OnchainTransaction table, same PENDING ->
// claim -> submit -> CONFIRMED states, same "unknown outcome, leave
// PENDING for reconciliation" posture) rather than the code, so a bug fix
// to one may need porting to the other — see send.ts's module docstring
// for the full rationale behind the pattern being copied.
//
// WHAT'S DELIBERATELY NOT WIRED IN HERE (unlike sendPayment()):
// touchContactLastPaid, executeOutgoingPaymentSavingsRules, and the
// payroll-completion hook are all Comparta-internal-identity concepts
// (a "contact," a savings rule keyed to the org's own buckets). A raw
// external cross-chain address doesn't fit that model cleanly, so this
// function does the ledger debit and nothing else post-commit. Add these
// back in per your own product decision if outgoing Unified Balance
// spends should also trigger them.
//
// UNIFIED BALANCE COVERAGE (step 5.5 below): a cross-chain spend draws ONLY
// from Circle Gateway's confirmed Unified Balance, which is a DIFFERENT
// number from this org's ledger balance checked in step 3 — the ledger
// includes Arc-native funds that were never deposited into Gateway.
// Unified Balance is funded ONLY explicitly via
// /wallet/unified-balance/deposit; there is no automatic sweep or
// just-in-time top-up. Step 5.5 requires the confirmed Unified Balance to
// already cover the transfer amount plus Gateway's fee — if it doesn't, the
// send fails before anything is submitted and asks the user to fund
// Unified Balance first.
//
// The fee check targets `totalCost = amount + feeEstimate`
// (estimateUnifiedBalanceSpendFee, computed once against the exact params
// spend() will use). Checking only the bare amount lets a send pass every
// check and still fail at Circle for lacking the ~$0.20-0.30 fee on top.

import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db/prisma";
import { sendUnifiedBalancePayment as circleSendUnified, CircleApiError } from "@/lib/circle/wallets";
import {
  UnifiedBalanceUnsupportedChainError,
  estimateUnifiedBalanceSpendFee,
  getUnifiedBalance,
} from "@/lib/circle/unifiedBalance";
import { toSmallestUnit, toDecimalString } from "@/lib/circle/amount";
import {
  assertAddressNotSanctioned,
  SanctionsScreeningError,
} from "@/lib/sanctions/screen";
import type { Chain, LedgerReferenceType, OnchainTransaction } from "@/app/generated/prisma/client";

export class SendUnifiedPaymentError extends Error {
  constructor(message: string, public readonly code: SendUnifiedErrorCode) {
    super(message);
    this.name = "SendUnifiedPaymentError";
  }
}

export type SendUnifiedErrorCode =
  | "INVALID_ADDRESS"
  | "SANCTIONED"
  | "SCREENING_UNAVAILABLE"
  | "UNSUPPORTED_CHAIN"
  | "INVALID_AMOUNT"
  | "INSUFFICIENT_BALANCE"
  | "PROVIDER_ERROR"
  | "ACCOUNT_NOT_FOUND"
  | "ALREADY_IN_FLIGHT";

export interface SendUnifiedPaymentInput {
  orgId: string;
  fromLedgerAccountId: string;
  /** Raw destination address — no Comparta identity resolution happens here. */
  toAddress: string;
  /** Which Unified-Balance-supported chain to deliver on — see
   * lib/circle/unifiedBalance.ts's UNIFIED_BALANCE_SUPPORTED_CHAINS. */
  destinationChain: Chain;
  /** Decimal string, e.g. "125.50". Must have at most 6 decimal places (USDC precision). */
  amount: string;
  memo?: string;
  referenceType: LedgerReferenceType;
  referenceId: string;
  idempotencyKey?: string;
}

export interface SendUnifiedPaymentResult {
  onchainTransactionId: string;
  circleTransactionId: string;
  status: "CONFIRMED";
  amount: string; // decimal string
  toAddress: string;
  destinationChain: Chain;
}

function buildResult(onchainTx: OnchainTransaction): SendUnifiedPaymentResult {
  return {
    onchainTransactionId: onchainTx.id,
    circleTransactionId: onchainTx.circleTransactionId ?? "",
    status: "CONFIRMED",
    amount: toDecimalString(onchainTx.amount),
    toAddress: onchainTx.counterpartyAddress,
    destinationChain: onchainTx.chain,
  };
}

export async function sendUnifiedBalancePayment(
  input: SendUnifiedPaymentInput
): Promise<SendUnifiedPaymentResult> {
  // 1. Basic address sanity check. Deliberately loose (no per-chain
  // checksum/format validation) — App Kit itself will reject a malformed
  // address, and duplicating chain-specific address validation here would
  // drift out of sync with whatever chains get added later.
  const toAddress = input.toAddress.trim();
  if (!toAddress) {
    throw new SendUnifiedPaymentError("A destination address is required.", "INVALID_ADDRESS");
  }

  // 1b. Sanctions screening on the raw destination wallet before any chain
  // read, write-ahead row, or Circle spend.
  try {
    await assertAddressNotSanctioned(toAddress);
  } catch (err) {
    if (err instanceof SanctionsScreeningError) {
      throw new SendUnifiedPaymentError(err.message, err.code);
    }
    throw err;
  }

  // 2. Validate amount.
  let amountSmallestUnit: bigint;
  try {
    amountSmallestUnit = toSmallestUnit(input.amount);
  } catch {
    throw new SendUnifiedPaymentError(
      `"${input.amount}" isn't a valid USDC amount. USDC supports at most 6 decimal places.`,
      "INVALID_AMOUNT"
    );
  }
  if (amountSmallestUnit <= 0n) {
    throw new SendUnifiedPaymentError("Amount must be greater than zero.", "INVALID_AMOUNT");
  }

  // 3. Resolve the source bucket and its wallet. The actual funds check
  // against Unified Balance happens in step 5.5 once the total cost
  // (amount + Gateway fee) is known.
  const ledgerAccount = await prisma.ledgerAccount.findFirst({
    where: { id: input.fromLedgerAccountId, orgId: input.orgId },
    include: { wallet: true },
  });
  if (!ledgerAccount) {
    throw new SendUnifiedPaymentError("Source ledger account not found.", "ACCOUNT_NOT_FOUND");
  }
  // Buckets exist before a wallet (created at signup); cross-chain sends
  // require a real wallet, so bail with a clear message instead of
  // dereferencing a missing relation.
  if (!ledgerAccount.wallet) {
    throw new SendUnifiedPaymentError(
      "Create a wallet before sending payments from this account.",
      "ACCOUNT_NOT_FOUND"
    );
  }
  const wallet = ledgerAccount.wallet;

  // Estimated once, against the exact same params spend() will use (see
  // buildSpendParams in lib/circle/unifiedBalance.ts) — this number is
  // what the confirmed Unified Balance must cover (transfer amount + fee)
  // before the spend is submitted.
  const feeEstimate = await estimateUnifiedBalanceSpendFee(
    wallet.arcAddress,
    toAddress,
    amountSmallestUnit,
    input.destinationChain
  );
  const totalCost = amountSmallestUnit + feeEstimate;

  const idempotencyKey = input.idempotencyKey ?? randomUUID();

  // 4. Find or create the write-ahead row, BEFORE calling Circle/App Kit.
  // Same pattern as sendPayment() steps 5-6 — see that file's module
  // docstring for the full idempotency rationale being mirrored here.
  let onchainTx = await prisma.onchainTransaction.findUnique({ where: { idempotencyKey } });

  if (onchainTx) {
    if (onchainTx.status === "CONFIRMED") {
      return buildResult(onchainTx);
    }
    if (onchainTx.status === "PENDING" && onchainTx.submittedAt) {
      throw new SendUnifiedPaymentError(
        "This payment is still being confirmed. Please don't retry - check back shortly.",
        "ALREADY_IN_FLIGHT"
      );
    }
  } else {
    try {
      onchainTx = await prisma.onchainTransaction.create({
        data: {
          walletId: wallet.id,
          fromLedgerAccountId: ledgerAccount.id,
          direction: "OUT",
          amount: amountSmallestUnit,
          counterpartyAddress: toAddress,
          chain: input.destinationChain,
          sourceChain: wallet.chain,
          status: "PENDING",
          idempotencyKey,
          referenceType: input.referenceType,
          referenceId: input.referenceId,
          memo: input.memo,
        },
      });
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        onchainTx = await prisma.onchainTransaction.findUniqueOrThrow({ where: { idempotencyKey } });
        if (onchainTx.status === "CONFIRMED") return buildResult(onchainTx);
        if (onchainTx.status === "PENDING" && onchainTx.submittedAt) {
          throw new SendUnifiedPaymentError(
            "This payment is still being confirmed. Please don't retry - check back shortly.",
            "ALREADY_IN_FLIGHT"
          );
        }
      } else {
        throw err;
      }
    }
  }

  // 5. Atomically claim the row right before calling Circle (compare-
  // and-swap on submittedAt) — same as sendPayment() step 6.
  const claim = await prisma.onchainTransaction.updateMany({
    where: { id: onchainTx.id, submittedAt: null },
    data: { status: "PENDING", submittedAt: new Date() },
  });
  if (claim.count === 0) {
    const fresh = await prisma.onchainTransaction.findUniqueOrThrow({ where: { id: onchainTx.id } });
    if (fresh.status === "CONFIRMED") return buildResult(fresh);
    throw new SendUnifiedPaymentError(
      "This payment is still being confirmed. Please don't retry - check back shortly.",
      "ALREADY_IN_FLIGHT"
    );
  }

  // 5.5. Unified Balance coverage check. There is NO automatic sweep or
  // just-in-time top-up into Gateway: Unified Balance changes only via the
  // explicit /wallet/unified-balance/deposit flow (which debits the chosen
  // buckets at funding time) or a spend. So the confirmed Unified Balance
  // must already cover the transfer amount plus Gateway's fee.
  const preSpend = await getUnifiedBalance(wallet.arcAddress);

  if (preSpend.totalConfirmed < totalCost) {
    // Nothing has been submitted to spend() yet, so this row is safe to
    // retry after the user funds Unified Balance.
    await prisma.onchainTransaction.update({
      where: { id: onchainTx.id },
      data: { status: "FAILED", submittedAt: null },
    });
    const short = totalCost - preSpend.totalConfirmed;
    throw new SendUnifiedPaymentError(
      `Unified Balance is short by ${toDecimalString(short)} USDC ` +
        `(have ${toDecimalString(preSpend.totalConfirmed)} confirmed, need ` +
        `${toDecimalString(totalCost)} including the cross-chain fee). Fund Unified Balance ` +
        `first (Wallet → Fund Unified Balance), wait until confirmed, then retry.`,
      "INSUFFICIENT_BALANCE"
    );
  }


  // 6. Submit the Unified Balance spend.
  let circleResult: Awaited<ReturnType<typeof circleSendUnified>>;
  try {
    circleResult = await circleSendUnified(
      wallet.arcAddress,
      toAddress,
      amountSmallestUnit,
      input.destinationChain
    );
  } catch (err) {
    if (err instanceof CircleApiError && err.cause instanceof UnifiedBalanceUnsupportedChainError) {
      // Un-claim — this is a request-shape error (bad chain), not a
      // provider-side failure, so it's always safe to retry after fixing
      // the input.
      await prisma.onchainTransaction.update({
        where: { id: onchainTx.id },
        data: { status: "FAILED", submittedAt: null },
      });
      throw new SendUnifiedPaymentError(err.cause.message, "UNSUPPORTED_CHAIN");
    }
    if (err instanceof CircleApiError) {
      // AMBIGUOUS — DO NOT MARK FAILED. wallets.ts#sendTransaction wraps
      // every AppKitSendError (including errors raised AFTER kit.send() may
      // have broadcast: status polling, explorer lookup, response parsing) as
      // a CircleApiError, so "CircleApiError" is NOT proof the send never
      // left custody. Marking it FAILED used to lose the on-chain outflow and
      // leave the ledger permanently ahead. Leave PENDING + submittedAt for
      // lib/circle/reconciliation.ts to resolve against Circle's transaction
      // listing. Only the unsupported-chain branch above is provably safe to
      // un-claim, because it fails before submission.
      console.error(
        `[sendUnifiedBalancePayment] Circle submission error for OnchainTransaction ` +
          `${onchainTx.id} - outcome unknown, left PENDING for reconciliation.`,
        err.cause ?? err
      );
      throw new SendUnifiedPaymentError(
        "This payment may have been submitted but we couldn't confirm it. Our team has been " +
          "notified - please don't retry until you hear back.",
        "PROVIDER_ERROR"
      );
    }
    // Unknown outcome (timeout, network error, process about to die) -
    // leave PENDING, submittedAt set. Same posture as sendPayment() step 7
    // — only lib/circle/reconciliation.ts may resolve this later.
    console.error(
      `[sendUnifiedBalancePayment] CRITICAL: Circle call for OnchainTransaction ${onchainTx.id} ` +
        `(idempotencyKey ${idempotencyKey}) did not complete cleanly - outcome unknown, ` +
        `left PENDING for reconciliation.`,
      err
    );
    throw new SendUnifiedPaymentError(
      "This payment may have been submitted but we couldn't confirm it. Our team has been notified - please don't retry until you hear back.",
      "PROVIDER_ERROR"
    );
  }

  // 7. Mark confirmed. A Unified Balance spend is ledger-neutral under
  // model C — the buckets were debited when Unified Balance was funded via
  // /wallet/unified-balance/deposit. Wrapped the same way as sendPayment()
  // step 8+: money has already left custody once we're here, so any
  // failure past this point must surface as a soft PROVIDER_ERROR, never
  // an unhandled 5xx.
  try {
    const confirmedTx = await prisma.onchainTransaction.update({
      where: { id: onchainTx.id },
      data: {
        status: "CONFIRMED",
        confirmedAt: new Date(),
        txHash: circleResult.circleTransactionId,
        circleTransactionId: circleResult.circleTransactionId,
      },
    });

    return buildResult(confirmedTx);
  } catch (lateErr) {
    console.error(
      `[sendUnifiedBalancePayment] Circle spend resolved (txHash=${circleResult.circleTransactionId}) but a ` +
        `post-submit step failed. Money has ALREADY left the wallet on-chain; DO NOT LET THE CALLER RETRY.`,
      lateErr
    );
    throw new SendUnifiedPaymentError(
      "The payment has been submitted to the network. Please don't retry — our team is verifying the final status.",
      "PROVIDER_ERROR"
    );
  }
}

function isUniqueConstraintError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: string }).code === "P2002"
  );
}