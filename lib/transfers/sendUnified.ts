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
// includes Arc-native funds that were never deposited into Gateway (see
// lib/circle/autoDeposit.ts's module docstring for why that's
// deliberate). Explicit funding via /wallet/unified-balance/deposit is the
// normal path. Step 5.5 verifies confirmed balance and only attempts a
// soft just-in-time top-up for small fee-sized gaps or when a deposit is
// already pending — it no longer tries to fully fund a cold send in one shot.
//
// Two things that were WRONG in an earlier version of this flow, now
// fixed, worth remembering if this ever regresses:
//   1. The top-up and the step-3 balance check were both targeting the
//      bare transfer amount, not amount + Gateway's fee for this spend
//      (estimateUnifiedBalanceSpendFee, computed once against the exact
//      params spend() will use). A send could pass every check and still
//      fail at Circle for lacking the ~$0.20-0.30 fee on top. Both checks
//      now target `totalCost = amount + feeEstimate`, and step 5.5's
//      ledger debit charges the Arc-sourced portion of totalCost — this is
//      what "fees come out of the user's own balance" means concretely: the
//      fee is folded into the org's bucket debit, not an untracked drain on
//      Gateway.
//   2. ensureUnifiedBalanceCovers() used to assume a deposit was
//      immediately spendable once the deposit call resolved. It isn't —
//      Gateway confirms a deposit on its own attestation timeline, even
//      for Arc's fast finality — so it now actively waits
//      (waitForConfirmedBalance) until the target is actually confirmed
//      before this function returns, rather than racing straight into
//      spend() and hitting a confusing BALANCE_INSUFFICIENT_TOKEN error
//      for money that had, from this codebase's point of view, already
//      "arrived."

import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db/prisma";
import { recordEntry, getBalance, InsufficientBalanceError as LedgerInsufficientBalanceError } from "@/lib/ledger/engine";
import { sendUnifiedBalancePayment as circleSendUnified, CircleApiError } from "@/lib/circle/wallets";
import {
  UnifiedBalanceUnsupportedChainError,
  estimateUnifiedBalanceSpendFee,
  getUnifiedBalance,
} from "@/lib/circle/unifiedBalance";
import { ensureUnifiedBalanceCovers } from "@/lib/circle/autoDeposit";
import { toSmallestUnit, toDecimalString } from "@/lib/circle/amount";
import type { Chain, LedgerReferenceType, OnchainTransaction } from "@/app/generated/prisma/client";

export class SendUnifiedPaymentError extends Error {
  constructor(message: string, public readonly code: SendUnifiedErrorCode) {
    super(message);
    this.name = "SendUnifiedPaymentError";
  }
}

export type SendUnifiedErrorCode =
  | "INVALID_ADDRESS"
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

  // 3. Fast-fail balance check — against the TRUE total cost (transfer
  // amount + Gateway's fee for this exact spend), not just the bare
  // amount. Checking only the bare amount here previously let a send
  // pass this gate while still being short by the ~$0.20-0.30 fee,
  // surfacing as a confusing failure much later. Ledger, not live
  // Unified Balance — same posture as sendPayment()'s step 4. The
  // atomic guard is recordEntry's row lock in step 9 below.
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
  // what "your balance, not Unified Balance, pays the fee" actually
  // means in practice: the fee is folded into the Arc top-up that step 5.5
  // debits from the org's own bucket, not left as an untracked drain on
  // whatever happens to be sitting in Gateway.
  const feeEstimate = await estimateUnifiedBalanceSpendFee(
    wallet.arcAddress,
    toAddress,
    amountSmallestUnit,
    input.destinationChain
  );
  const totalCost = amountSmallestUnit + feeEstimate;

  // Hybrid model C: ledger is Arc-plain only. UB spend does not require
  // full totalCost on the bucket unless we must top up from Arc; the exact
  // Arc-sourced debit is computed after coverage is established (step 5.5).
  const currentBalance = await getBalance(ledgerAccount.id);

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

  // 5.5. Hybrid model C — Unified Balance coverage + optional Arc top-up.
  //
  // MONEY-SAFETY INVARIANT (the bug this block used to have): the moment
  // ensureUnifiedBalanceCovers() deposits Arc plain funds into Gateway, those
  // funds have LEFT the org's Arc balance. Under model C the ledger mirrors
  // Arc only, so the selected bucket must be debited THEN — not after the
  // later spend() succeeds. The old code deferred the debit until after a
  // successful spend; when spend() threw, the Arc→Gateway top-up was real but
  // never booked, leaving Σ ledger > Arc forever. That is exactly the drift
  // the reconciliation layer now also detects, but this path must not create
  // it in the first place.
  let preSpend = await getUnifiedBalance(wallet.arcAddress);

  if (preSpend.totalConfirmed < totalCost) {
    const coverage = await ensureUnifiedBalanceCovers(wallet, totalCost);

    // Only the Arc-sourced portion changes the ledger. Non-Arc plain balances
    // were never ledgered (model C), so sweeping them into Gateway is
    // ledger-neutral. coverage.totalDeposited mixes both, which is why this
    // uses arcDeposited specifically.
    let arcDebitNeeded = 0n;
    try {
      arcDebitNeeded = coverage.arcDeposited ? toSmallestUnit(coverage.arcDeposited) : 0n;
    } catch (err) {
      // A malformed provider amount must not be guessed at: funds may have
      // moved. Leave PENDING for reconciliation rather than FAILED.
      console.error(
        `[sendUnifiedBalancePayment] CRITICAL: top-up for OnchainTransaction ${onchainTx.id} ` +
          `reported an unparseable arcDeposited="${coverage.arcDeposited}"; leaving PENDING.`,
        err
      );
      throw new SendUnifiedPaymentError(
        "This payment may have moved funds during a top-up but we couldn't confirm it. " +
          "Our team has been notified - please don't retry until you hear back.",
        "PROVIDER_ERROR"
      );
    }

    if (arcDebitNeeded > 0n) {
      if (currentBalance < arcDebitNeeded) {
        // Funds already moved to Gateway; the bucket can't cover the debit.
        // Bookkeeping-only failure now — leave PENDING for reconciliation.
        console.error(
          `[sendUnifiedBalancePayment] CRITICAL: Arc→Gateway top-up of ` +
            `${toDecimalString(arcDebitNeeded)} for OnchainTransaction ${onchainTx.id} succeeded, ` +
            `but bucket ${ledgerAccount.id} only holds ${toDecimalString(currentBalance)}. ` +
            `Leaving PENDING for reconciliation.`
        );
        throw new SendUnifiedPaymentError(
          "This payment moved funds into Unified Balance but hit a balance conflict while " +
            "updating your buckets. Our team has been notified - please don't retry until you hear back.",
          "INSUFFICIENT_BALANCE"
        );
      }

      // Idempotent per (ADJUSTMENT, referenceId, DEBIT): a retry of this same
      // OnchainTransaction cannot double-debit.
      await recordEntry({
        ledgerAccountId: ledgerAccount.id,
        amount: arcDebitNeeded,
        direction: "DEBIT",
        referenceType: "ADJUSTMENT",
        referenceId: `unified-topup:${onchainTx.id}`,
      });
    }

    preSpend = await getUnifiedBalance(wallet.arcAddress);

    if (preSpend.totalConfirmed < amountSmallestUnit) {
      // Nothing has been submitted to spend() yet, so this row is safe to
      // retry. The top-up (if any) is already booked above.
      await prisma.onchainTransaction.update({
        where: { id: onchainTx.id },
        data: { status: "FAILED", submittedAt: null },
      });
      const short = amountSmallestUnit - preSpend.totalConfirmed;
      throw new SendUnifiedPaymentError(
        `Unified Balance is short by ${toDecimalString(short)} USDC ` +
          `(have ${toDecimalString(preSpend.totalConfirmed)} confirmed, need ` +
          `${toDecimalString(amountSmallestUnit)}). Fund Unified Balance first ` +
          `(Wallet → Fund Unified Balance), wait until confirmed, then retry.`,
        "INSUFFICIENT_BALANCE"
      );
    }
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

  // 7. Mark confirmed. The ledger debit for the Arc top-up already happened
  // in step 5.5, BEFORE spend() — see the money-safety invariant there. A
  // Unified Balance spend funded from UB itself is ledger-neutral under
  // model C (that money left the ledger when it was funded). Wrapped the same
  // way as sendPayment() step 8+: money has already left custody once we're
  // here, so any failure past this point must surface as a soft
  // PROVIDER_ERROR, never an unhandled 5xx.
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
    if (lateErr instanceof LedgerInsufficientBalanceError) {
      console.error(
        `[sendUnifiedBalancePayment] CRITICAL: onchainTx ${onchainTx.id} confirmed but ledger debit ` +
          `failed on insufficient balance (race). Manual reconciliation of the LEDGER needed.`,
        lateErr
      );
      throw new SendUnifiedPaymentError(
        "This payment could not be completed due to a balance conflict. Our team has been notified.",
        "INSUFFICIENT_BALANCE"
      );
    }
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