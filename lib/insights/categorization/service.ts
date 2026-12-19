// lib/insights/categorization/service.ts
//
// Orchestrates categorization for a single OnchainTransaction: try the
// deterministic rule first (lib/insights/categorization/rules.ts), fall
// back to the LLM (lib/insights/categorization/llmCategorize.ts) if no
// rule matches, and persist exactly one TransactionCategorization row
// per transaction (see the model's schema comment for why this is an
// upsert-style "current state" row rather than an append-only log).
//
// This module is the ONLY place that writes TransactionCategorization -
// mirrors every other "one module owns one table" convention in this
// codebase (lib/ledger/engine.ts for LedgerEntry, lib/savings/yield.ts
// for YieldPosition, etc.).

import { prisma } from "@/lib/db/prisma";
import {
  ensureCuratedCategories,
  listActiveCategories,
  UNTAGGED_CATEGORY_NAME,
} from "./seed";
import { deriveRuleBasedCategory } from "./rules";
import type { TransactionCategorization, TransactionCategory } from "@/app/generated/prisma/client";

export class InsightsValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InsightsValidationError";
  }
}

export class CategorizationNotFoundError extends Error {
  constructor() {
    super("Categorization not found");
    this.name = "CategorizationNotFoundError";
  }
}

// LLM suggestions at or above this confidence auto-apply with no user
// action needed; below it, the suggestion is still applied (so every
// transaction has SOME category the moment it's processed - the
// dashboard is never missing data) but flagged needsConfirmation=true
// for one-tap accept/override, per the spec's "surface low-confidence
// suggestions... rather than silently auto-applying them."
export const CONFIDENCE_THRESHOLD_BPS = 7000; // 70%

/**
 * Categorizes ONE OnchainTransaction. Idempotent by default - if it
 * already has a categorization, returns the existing row unchanged
 * unless `force` is true (e.g. an admin "re-run categorization" action).
 * Never throws for a categorization-quality reason (LLM failure falls
 * back to "Other"/0% via llmCategorize.ts's own fallback) - only throws
 * if the transaction itself doesn't exist.
 */
export async function categorizeTransaction(
  onchainTransactionId: string,
  options: { force?: boolean } = {}
): Promise<TransactionCategorization> {
  const tx = await prisma.onchainTransaction.findUnique({
    where: { id: onchainTransactionId },
    include: { wallet: { select: { orgId: true } }, categorization: true },
  });
  if (!tx) {
    throw new InsightsValidationError(`OnchainTransaction ${onchainTransactionId} not found.`);
  }
  if (tx.categorization && !options.force) {
    return tx.categorization;
  }

  const orgId = tx.wallet.orgId;
  const categories = await listActiveCategories(orgId);

  // 1. Category from the transaction memo (#tag, category: X, or a known
  //    category name mentioned in the memo).
  const memoCategoryName = deriveMemoCategoryName(
    tx.memo,
    categories.map((c) => c.name)
  );
  if (memoCategoryName) {
    const category = await getOrCreateNamedCategory(orgId, memoCategoryName);
    return upsertCategorization(orgId, onchainTransactionId, {
      categoryId: category.id,
      source: "RULE",
      confidenceBps: null,
      needsConfirmation: false,
      llmSuggestedCategoryName: null,
      llmReasoning: null,
    });
  }

  // 2. Deterministic rules (e.g. PAYROLL_RUN -> Payroll).
  const ruleCategoryName = deriveRuleBasedCategory({
    referenceType: tx.referenceType,
    direction: tx.direction,
  });

  if (ruleCategoryName) {
    const category = await getOrCreateNamedCategory(orgId, ruleCategoryName);
    return upsertCategorization(orgId, onchainTransactionId, {
      categoryId: category.id,
      source: "RULE",
      confidenceBps: null,
      needsConfirmation: false,
      llmSuggestedCategoryName: null,
      llmReasoning: null,
    });
  }

  // 3. Forget-to-tag fallback: reuse the tag from a previous transaction
  //    to the same counterparty wallet (same direction) in this org.
  const priorTag = await prisma.transactionCategorization.findFirst({
    where: {
      orgId,
      onchainTransactionId: { not: onchainTransactionId },
      category: { name: { not: UNTAGGED_CATEGORY_NAME } },
      onchainTransaction: {
        wallet: { orgId },
        counterpartyAddress: tx.counterpartyAddress,
        direction: tx.direction,
      },
    },
    // Use the latest transaction to that wallet, so tagging a newer
    // transaction overrides an older tag for future ones.
    orderBy: { onchainTransaction: { createdAt: "desc" } },
    select: { categoryId: true },
  });

  if (priorTag) {
    return upsertCategorization(orgId, onchainTransactionId, {
      categoryId: priorTag.categoryId,
      source: "RULE",
      confidenceBps: null,
      needsConfirmation: false,
      llmSuggestedCategoryName: null,
      llmReasoning: null,
    });
  }

  // 4. Default: every untagged transaction is tagged "Untagged".
  const untagged = await getOrCreateNamedCategory(orgId, UNTAGGED_CATEGORY_NAME);
  return upsertCategorization(orgId, onchainTransactionId, {
    categoryId: untagged.id,
    source: "RULE",
    confidenceBps: null,
    needsConfirmation: false,
    llmSuggestedCategoryName: null,
    llmReasoning: null,
  });
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Extracts a category/tag name from a transaction memo. Supports:
 *   "category: Marketing", "tag=Marketing", "#Marketing",
 *   or a memo mentioning an existing category name (e.g. "Payroll July").
 */
function deriveMemoCategoryName(
  memo: string | null,
  categoryNames: string[]
): string | null {
  if (!memo) return null;
  const text = memo.trim();
  if (!text) return null;

  let raw: string | null = null;

  const explicit = /(?:^|\s)(?:category|tag)\s*[:=]\s*([A-Za-z0-9][A-Za-z0-9 &/_-]{0,59})/i.exec(
    text
  );
  if (explicit) raw = explicit[1] ?? null;

  if (!raw) {
    const hash = /(?:^|\s)#([A-Za-z0-9][A-Za-z0-9_/-]{0,59})/.exec(text);
    if (hash) raw = hash[1] ?? null;
  }

  if (!raw) {
    const lower = text.toLowerCase();
    for (const name of categoryNames) {
      if (name.toLowerCase() === UNTAGGED_CATEGORY_NAME.toLowerCase()) continue;
      const pattern = new RegExp(
        `(?:^|[^a-z0-9])${escapeRegExp(name.toLowerCase())}(?:[^a-z0-9]|$)`,
        "i"
      );
      if (pattern.test(lower)) return name;
    }
    return null;
  }

  const cleaned = raw
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[.,;:]+$/, "")
    .slice(0, 60);
  if (!cleaned) return null;
  const existing = categoryNames.find(
    (n) => n.toLowerCase() === cleaned.toLowerCase()
  );
  return existing ?? cleaned;
}

/**
 * Categorizes all CONFIRMED transactions for an org that don't have a
 * categorization row yet, oldest first so memo/wallet-history rules see
 * earlier tags. Best-effort: never throws for per-row failures.
 */
export async function categorizeUncategorizedForOrg(
  orgId: string
): Promise<{ categorized: number; failed: number }> {
  await ensureCuratedCategories(orgId);

  let categorized = 0;
  let failed = 0;

  for (let batch = 0; batch < 10; batch++) {
    const candidates = await prisma.onchainTransaction.findMany({
      where: {
        wallet: { orgId },
        status: "CONFIRMED",
        categorization: null,
      },
      orderBy: { createdAt: "asc" },
      take: 200,
      select: { id: true },
    });
    if (candidates.length === 0) break;

    for (const { id } of candidates) {
      try {
        await categorizeTransaction(id);
        categorized++;
      } catch (err) {
        console.error(`[categorization] failed to categorize ${id}`, err);
        failed++;
      }
    }
  }

  return { categorized, failed };
}

async function getOrCreateNamedCategory(orgId: string, name: string): Promise<TransactionCategory> {
  await ensureCuratedCategories(orgId); // covers the "Other" fallback and every other curated name
  const existing = await prisma.transactionCategory.findFirst({ where: { orgId, name } });
  if (existing) return existing;
  // A category name outside the curated set that doesn't exist yet as a
  // CUSTOM category either - shouldn't happen given llmCategorize.ts's
  // allow-list enforcement, but create it defensively rather than crash
  // a categorization run over a naming edge case.
  return prisma.transactionCategory.create({ data: { orgId, name, kind: "CUSTOM" } });
}

interface UpsertCategorizationFields {
  categoryId: string;
  source: "RULE" | "LLM" | "MANUAL";
  confidenceBps: number | null;
  needsConfirmation: boolean;
  llmSuggestedCategoryName: string | null;
  llmReasoning: string | null;
}

async function upsertCategorization(
  orgId: string,
  onchainTransactionId: string,
  fields: UpsertCategorizationFields
): Promise<TransactionCategorization> {
  return prisma.transactionCategorization.upsert({
    where: { onchainTransactionId },
    create: { orgId, onchainTransactionId, ...fields },
    update: {
      categoryId: fields.categoryId,
      source: fields.source,
      confidenceBps: fields.confidenceBps,
      needsConfirmation: fields.needsConfirmation,
      // Preserve the ORIGINAL llm suggestion fields on every update
      // except when this update itself IS a fresh LLM run (force
      // re-categorization) - a MANUAL override should never blank out
      // what the LLM originally said, since that's the audit trail
      // lib/insights/categorization for eval purposes depends on.
      ...(fields.source === "LLM"
        ? { llmSuggestedCategoryName: fields.llmSuggestedCategoryName, llmReasoning: fields.llmReasoning }
        : {}),
      confirmedAt: fields.needsConfirmation ? null : new Date(),
    },
  });
}

// ── user-facing actions ─────────────────────────────────────────────────

export async function listPendingCategorizations(orgId: string) {
  return prisma.transactionCategorization.findMany({
    where: { orgId, needsConfirmation: true },
    include: { category: true, onchainTransaction: true },
    orderBy: { createdAt: "desc" },
  });
}

/** One-tap accept: the LLM's suggested category is correct as-is - clears needsConfirmation, no category change. */
export async function confirmCategorization(
  orgId: string,
  categorizationId: string
): Promise<TransactionCategorization> {
  const existing = await prisma.transactionCategorization.findFirst({
    where: { id: categorizationId, orgId },
  });
  if (!existing) throw new CategorizationNotFoundError();

  return prisma.transactionCategorization.update({
    where: { id: categorizationId },
    data: { needsConfirmation: false, confirmedAt: new Date() },
  });
}

/** Override by categorization id - used from the pending-confirmation queue when the LLM's suggestion was wrong. */
export async function overrideCategorization(
  orgId: string,
  categorizationId: string,
  categoryId: string
): Promise<TransactionCategorization> {
  const existing = await prisma.transactionCategorization.findFirst({
    where: { id: categorizationId, orgId },
  });
  if (!existing) throw new CategorizationNotFoundError();

  await assertCategoryBelongsToOrg(orgId, categoryId);

  return prisma.transactionCategorization.update({
    where: { id: categorizationId },
    data: { categoryId, source: "MANUAL", needsConfirmation: false, confirmedAt: new Date() },
  });
}

/**
 * Sets/changes the category for ANY already-categorized transaction
 * directly by transaction id - the general "change category" action a
 * UI would wire to a dropdown on any transaction row, independent of
 * whether it was ever pending confirmation.
 */
export async function setTransactionCategory(
  orgId: string,
  onchainTransactionId: string,
  categoryId: string
): Promise<TransactionCategorization> {
  await assertCategoryBelongsToOrg(orgId, categoryId);

  const tx = await prisma.onchainTransaction.findFirst({
    where: { id: onchainTransactionId, wallet: { orgId } },
  });
  if (!tx) {
    throw new InsightsValidationError("Transaction not found on this organization.");
  }

  const categorization = await prisma.transactionCategorization.upsert({
    where: { onchainTransactionId },
    create: {
      orgId,
      onchainTransactionId,
      categoryId,
      source: "MANUAL",
      needsConfirmation: false,
      confirmedAt: new Date(),
    },
    update: { categoryId, source: "MANUAL", needsConfirmation: false, confirmedAt: new Date() },
  });

  // Applying a tag to one transaction to a wallet also fixes earlier
  // (still-Untagged) transactions to that same wallet/direction.
  await prisma.transactionCategorization.updateMany({
    where: {
      orgId,
      onchainTransactionId: { not: onchainTransactionId },
      category: { name: UNTAGGED_CATEGORY_NAME },
      onchainTransaction: {
        wallet: { orgId },
        counterpartyAddress: tx.counterpartyAddress,
        direction: tx.direction,
      },
    },
    data: { categoryId, needsConfirmation: false, confirmedAt: new Date() },
  });

  return categorization;
}

async function assertCategoryBelongsToOrg(orgId: string, categoryId: string): Promise<void> {
  const category = await prisma.transactionCategory.findFirst({ where: { id: categoryId, orgId } });
  if (!category) {
    throw new InsightsValidationError("Category not found on this organization.");
  }
}

// ── category CRUD (custom categories only - SYSTEM ones are seed-managed) ──

export async function createCustomCategory(orgId: string, name: string): Promise<TransactionCategory> {
  const trimmed = name.trim();
  if (!trimmed) throw new InsightsValidationError("Category name cannot be empty.");
  if (trimmed.length > 60) throw new InsightsValidationError("Category name is too long (max 60 characters).");

  try {
    return await prisma.transactionCategory.create({
      data: { orgId, name: trimmed, kind: "CUSTOM" },
    });
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new InsightsValidationError(`A category named "${trimmed}" already exists.`);
    }
    throw err;
  }
}

export async function archiveCustomCategory(orgId: string, categoryId: string): Promise<TransactionCategory> {
  const category = await prisma.transactionCategory.findFirst({ where: { id: categoryId, orgId } });
  if (!category) throw new InsightsValidationError("Category not found on this organization.");
  if (category.kind === "SYSTEM") {
    throw new InsightsValidationError("Curated categories can't be archived.");
  }
  return prisma.transactionCategory.update({ where: { id: categoryId }, data: { archived: true } });
}

function isUniqueConstraintError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: string }).code === "P2002"
  );
}