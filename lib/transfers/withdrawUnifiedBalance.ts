// lib/transfers/withdrawUnifiedBalance.ts
//
// The reverse of fundUnifiedBalance: move USDC OUT of Circle Gateway's
// Unified Balance and back onto Arc, crediting one or more buckets.
//
//   1. Validate allocations (sum = amount).
//   2. Require confirmed Unified Balance to cover amount + Gateway fee.
//   3. Spend to the org's own Arc address (sendUnifiedBalancePayment).
//   4. CREDIT the selected buckets (ledger receives the money back).
//
// The Gateway fee is paid from Unified Balance, not from the credited
// buckets, so a withdrawal of 10.00 credits exactly 10.00 and UB drops by
// 10.00 + fee. This mirrors fundUnifiedBalance, where the ledger leaves
// with the money and UB gains it.

import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db/prisma";
import { recordEntry, InsufficientBalanceError } from "@/lib/ledger/engine";
import { CircleApiError } from "@/lib/circle/wallets";
import { estimateUnifiedBalanceSpendFee, getUnifiedBalance } from "@/lib/circle/unifiedBalance";
import { sendUnifiedBalancePayment, SendUnifiedPaymentError } from "@/lib/transfers/sendUnified";
import { toSmallestUnit, toDecimalString } from "@/lib/circle/amount";
import type { Chain } from "@/app/generated/prisma/client";

export class WithdrawUnifiedError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "INVALID_AMOUNT"
      | "INVALID_ALLOCATION"
      | "INSUFFICIENT_UNIFIED"
      | "UNSUPPORTED_CHAIN"
      | "NO_WALLET"
      | "PROVIDER_ERROR"
      | "ALREADY_IN_FLIGHT"
  ) {
    super(message);
    this.name = "WithdrawUnifiedError";
  }
}

export interface WithdrawBucketInput {
  ledgerAccountId: string;
  /** Decimal string, e.g. "20.00" */
  amount: string;
}

export interface WithdrawUnifiedBalanceInput {
  orgId: string;
  /** Total to withdraw — must equal sum of allocations. */
  amount: string;
  allocations: WithdrawBucketInput[];
  idempotencyKey?: string;
}

export interface WithdrawUnifiedBalanceResult {
  withdraw: {
    txHash: string;
    destinationChain: Chain;
  };
  credited: { ledgerAccountId: string; amount: string }[];
}

export async function withdrawUnifiedBalanceToBuckets(
  input: WithdrawUnifiedBalanceInput
): Promise<WithdrawUnifiedBalanceResult> {
  let total: bigint;
  try {
    total = toSmallestUnit(input.amount);
  } catch {
    throw new WithdrawUnifiedError(`"${input.amount}" isn't a valid USDC amount.`, "INVALID_AMOUNT");
  }
  if (total <= 0n) {
    throw new WithdrawUnifiedError("Amount must be greater than zero.", "INVALID_AMOUNT");
  }
  if (!input.allocations.length) {
    throw new WithdrawUnifiedError("Select at least one bucket to credit.", "INVALID_ALLOCATION");
  }

  const parsedAllocs: { ledgerAccountId: string; amount: bigint }[] = [];
  let allocSum = 0n;
  const seen = new Set<string>();
  for (const a of input.allocations) {
    if (seen.has(a.ledgerAccountId)) {
      throw new WithdrawUnifiedError("Duplicate bucket in allocations.", "INVALID_ALLOCATION");
    }
    seen.add(a.ledgerAccountId);
    let amt: bigint;
    try {
      amt = toSmallestUnit(a.amount);
    } catch {
      throw new WithdrawUnifiedError(`Invalid allocation amount "${a.amount}".`, "INVALID_AMOUNT");
    }
    if (amt <= 0n) {
      throw new WithdrawUnifiedError("Each allocation must be greater than zero.", "INVALID_AMOUNT");
    }
    allocSum += amt;
    parsedAllocs.push({ ledgerAccountId: a.ledgerAccountId, amount: amt });
  }
  if (allocSum !== total) {
    throw new WithdrawUnifiedError(
      `Allocations sum to ${toDecimalString(allocSum)} USDC but withdrawal amount is ${toDecimalString(total)} USDC.`,
      "INVALID_ALLOCATION"
    );
  }

  const wallet = await prisma.wallet.findFirst({ where: { orgId: input.orgId } });
  if (!wallet) {
    throw new WithdrawUnifiedError("No wallet provisioned for this organization.", "NO_WALLET");
  }

  for (const a of parsedAllocs) {
    const account = await prisma.ledgerAccount.findFirst({
      where: { id: a.ledgerAccountId, orgId: input.orgId, archived: false },
    });
    if (!account) {
      throw new WithdrawUnifiedError(`Bucket ${a.ledgerAccountId} not found.`, "INVALID_ALLOCATION");
    }
  }

  // Settlement is always the wallet's own chain (Arc), where the ledger
  // lives. Refuse anything else rather than credit buckets for funds that
  // landed on a chain the ledger doesn't track.
  const destinationChain = wallet.chain;

  const snapshot = await getUnifiedBalance(wallet.arcAddress);
  if (snapshot.totalConfirmed < total) {
    throw new WithdrawUnifiedError(
      `Unified Balance is short by ${toDecimalString(total - snapshot.totalConfirmed)} USDC ` +
        `(have ${toDecimalString(snapshot.totalConfirmed)} confirmed, need ${toDecimalString(total)}).`,
      "INSUFFICIENT_UNIFIED"
    );
  }

  // Fee is charged on top of the amount, so require confirmed balance to
  // cover both. estimateSpend is only meaningful once the amount itself is
  // covered, which is why it runs after the check above.
  const feeEstimate = await estimateUnifiedBalanceSpendFee(
    wallet.arcAddress,
    wallet.arcAddress,
    total,
    destinationChain
  );
  const totalCost = total + feeEstimate;
  if (snapshot.totalConfirmed < totalCost) {
    throw new WithdrawUnifiedError(
      `Unified Balance needs ${toDecimalString(totalCost)} USDC to cover this withdrawal ` +
        `plus the Gateway fee (${toDecimalString(feeEstimate)}). ` +
        `Have ${toDecimalString(snapshot.totalConfirmed)} confirmed.`,
      "INSUFFICIENT_UNIFIED"
    );
  }

  const idem = input.idempotencyKey ?? randomUUID();

  let transfer: Awaited<ReturnType<typeof sendUnifiedBalancePayment>>;
  try {
    transfer = await sendUnifiedBalancePayment({
      orgId: input.orgId,
      fromLedgerAccountId: parsedAllocs[0].ledgerAccountId,
      toAddress: wallet.arcAddress,
      destinationChain,
      amount: toDecimalString(total),
      memo: "Unified Balance withdrawal",
      referenceType: "ADJUSTMENT",
      referenceId: `ub-withdraw:${idem}`,
      idempotencyKey: `unified-withdraw-${idem}`,
    });
  } catch (err) {
    if (err instanceof SendUnifiedPaymentError) {
      const code =
        err.code === "ALREADY_IN_FLIGHT"
          ? "ALREADY_IN_FLIGHT"
          : err.code === "UNSUPPORTED_CHAIN"
            ? "UNSUPPORTED_CHAIN"
            : err.code === "INVALID_AMOUNT"
              ? "INVALID_AMOUNT"
              : err.code === "INSUFFICIENT_BALANCE"
                ? "INSUFFICIENT_UNIFIED"
                : err.code === "ACCOUNT_NOT_FOUND"
                  ? "NO_WALLET"
                  : "PROVIDER_ERROR";
      throw new WithdrawUnifiedError(err.message, code);
    }
    if (err instanceof CircleApiError) {
      throw new WithdrawUnifiedError(err.message, "PROVIDER_ERROR");
    }
    throw new WithdrawUnifiedError(
      err instanceof Error ? err.message : "Withdrawal failed",
      "PROVIDER_ERROR"
    );
  }

  const txHash = transfer.circleTransactionId;

  // Ledger credits only after the spend succeeded. referenceId is stable per
  // bucket + tx so retries of recordEntry are idempotent.
  const credited: { ledgerAccountId: string; amount: string }[] = [];
  for (const a of parsedAllocs) {
    try {
      await recordEntry({
        ledgerAccountId: a.ledgerAccountId,
        amount: a.amount,
        direction: "CREDIT",
        referenceType: "ADJUSTMENT",
        referenceId: `ub-withdraw:${txHash}:${a.ledgerAccountId}`,
      });
      credited.push({
        ledgerAccountId: a.ledgerAccountId,
        amount: toDecimalString(a.amount),
      });
    } catch (err) {
      if (err instanceof InsufficientBalanceError) {
        console.error(
          `[withdrawUnifiedBalance] CRITICAL: spend ${txHash} succeeded but ledger credit failed for ${a.ledgerAccountId}`,
          err
        );
        throw new WithdrawUnifiedError(
          "Withdrawal succeeded on-chain but updating bucket balances failed. Support has been notified — do not retry the same withdrawal.",
          "PROVIDER_ERROR"
        );
      }
      throw err;
    }
  }

  return {
    withdraw: {
      txHash,
      destinationChain,
    },
    credited,
  };
}
