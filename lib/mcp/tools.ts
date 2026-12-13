// lib/mcp/tools.ts
//
// Comparta's money MCP tools. Each tool is a small, validated wrapper around
// the existing service layer (never a second money path): transfers go through
// sendPayment(), Nigerian payouts through createOfframpOrder(), invoices and
// payment links through their services.
//
// Tools marked kind="write" move money or change state. The chat API only runs
// them after the user confirms the exact previewed action list.

import { randomUUID } from "node:crypto";
import { nanoid } from "nanoid";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { listBucketsWithBalances } from "@/lib/buckets/service";
import { getBalance } from "@/lib/ledger/engine";
import { listContacts } from "@/lib/contacts/service";
import { resolve, ResolverError } from "@/lib/identity/resolver";
import { toDecimalString, toSmallestUnit } from "@/lib/circle/amount";
import { sendPayment, SendPaymentError } from "@/lib/transfers/send";
import {
  createInvoice,
  getInvoice,
  listInvoices,
  sendInvoice,
  voidInvoice,
} from "@/lib/invoices/service";
import {
  createPaymentLink,
  getPaymentLinkWithUsage,
  listPaymentLinks,
  pausePaymentLink,
  resumePaymentLink,
} from "@/lib/paymentLinks/service";
import { createOfframpOrder, listPajBankAccounts, registerPajBankAccount } from "@/lib/paj/service";
import { listPajBanks } from "@/lib/paj/api";
import { explorerTxUrl } from "@/lib/config/networkProfiles";
import { resolveAppNetwork } from "@/lib/config/network";
import type { ChatBlock, ChartSpec } from "@/lib/chat/types";
import type { Chain, InvoiceStatus, PaymentLinkStatus } from "@/app/generated/prisma/client";

export interface McpContext {
  orgId: string;
  userId: string;
  role: string;
}

export interface McpCallOptions {
  /** Stable per logical action, so a retried confirmation can't double-send. */
  idempotencyKey?: string;
  /** Public origin used for invoice/payment-link URLs. */
  baseUrl?: string;
}

export type ToolKind = "read" | "write";

export interface ToolResult {
  summary: string;
  data?: ChatBlock;
  chart?: ChartSpec;
  link?: string;
}

export class McpToolError extends Error {
  constructor(
    message: string,
    public readonly code = "TOOL_ERROR"
  ) {
    super(message);
    this.name = "McpToolError";
  }
}

interface McpToolBase {
  name: string;
  description: string;
  kind: ToolKind;
  inputSchema: Record<string, unknown>;
}

export interface McpTool extends McpToolBase {
  schema: z.ZodTypeAny;
  run: (ctx: McpContext, args: unknown, options: McpCallOptions) => Promise<ToolResult>;
}

function defineTool<T extends z.ZodTypeAny>(def: {
  name: string;
  description: string;
  kind: ToolKind;
  inputSchema: Record<string, unknown>;
  schema: T;
  run: (ctx: McpContext, args: z.infer<T>, options: McpCallOptions) => Promise<ToolResult>;
}): McpTool {
  return def as unknown as McpTool;
}

const emptyArgs = z.object({});

const amountSchema = z
  .string()
  .trim()
  .regex(/^\d+(\.\d{1,6})?$/, "Use a USDC amount like 10 or 12.50 (max 6 decimals).");

const periodSchema = z
  .enum([
    "today",
    "yesterday",
    "last_7_days",
    "last_30_days",
    "this_month",
    "last_month",
    "this_year",
    "all_time",
  ])
  .optional();

const directionSchema = z.enum(["IN", "OUT"]).optional();

function money(amount: bigint): string {
  return toDecimalString(amount);
}

function maskAccount(account: string | null | undefined): string | null {
  if (!account) return null;
  const digits = account.replace(/\D/g, "");
  if (digits.length <= 4) return `••••${digits}`;
  return `••••${digits.slice(-4)}`;
}

function truncateAddress(address: string): string {
  return address.length > 14 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}

function isArcChain(chain: Chain): boolean {
  return resolveAppNetwork() === "mainnet" ? chain === "ARC_MAINNET" : chain === "ARC_TESTNET";
}

function explorerFor(tx: { txHash: string | null; chain: Chain }): string | null {
  if (!tx.txHash || !isArcChain(tx.chain)) return null;
  return explorerTxUrl(resolveAppNetwork(), tx.txHash);
}

function invoiceDescription(lineItems: unknown): string | null {
  if (!Array.isArray(lineItems) || lineItems.length === 0) return null;
  const first = lineItems[0] as { description?: unknown };
  return typeof first?.description === "string" ? first.description : null;
}

function periodRange(
  period?: string,
  from?: string,
  to?: string
): { gte?: Date; lte?: Date } {
  if (from || to) {
    const range: { gte?: Date; lte?: Date } = {};
    if (from) {
      const d = new Date(from);
      if (!Number.isNaN(d.getTime())) range.gte = d;
    }
    if (to) {
      const d = new Date(to);
      if (!Number.isNaN(d.getTime())) range.lte = d;
    }
    return range;
  }

  const now = new Date();
  const startOfDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = 24 * 60 * 60 * 1000;

  switch (period) {
    case "today":
      return { gte: startOfDay(now) };
    case "yesterday": {
      const end = startOfDay(now);
      return { gte: new Date(end.getTime() - day), lte: end };
    }
    case "last_7_days":
      return { gte: new Date(startOfDay(now).getTime() - 6 * day) };
    case "last_30_days":
      return { gte: new Date(startOfDay(now).getTime() - 29 * day) };
    case "this_month":
      return { gte: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)) };
    case "last_month": {
      const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
      const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
      return { gte: start, lte: end };
    }
    case "this_year":
      return { gte: new Date(Date.UTC(now.getUTCFullYear(), 0, 1)) };
    case "all_time":
      return {};
    default:
      return { gte: new Date(startOfDay(now).getTime() - 29 * day) };
  }
}

async function resolveBucket(orgId: string, from?: string) {
  const buckets = await prisma.ledgerAccount.findMany({
    where: { orgId, archived: false },
    include: { wallet: true },
    orderBy: { createdAt: "asc" },
  });
  if (buckets.length === 0) {
    throw new McpToolError("You don't have any buckets yet.", "NO_BUCKET");
  }

  if (!from?.trim()) {
    const org = await prisma.organization.findUnique({
      where: { id: orgId },
      select: { defaultLedgerAccountId: true },
    });
    const byDefault = org?.defaultLedgerAccountId
      ? buckets.find((b) => b.id === org.defaultLedgerAccountId)
      : undefined;
    const operating = buckets.find((b) => b.name.toLowerCase() === "operating");
    return byDefault ?? operating ?? buckets.find((b) => b.wallet) ?? buckets[0];
  }

  const q = from.trim().toLowerCase();
  const match =
    buckets.find((b) => b.id === from) ??
    buckets.find((b) => b.name.toLowerCase() === q) ??
    buckets.find((b) => b.name.toLowerCase().includes(q));
  if (!match) {
    throw new McpToolError(
      `I couldn't find a bucket called "${from}". Your buckets: ${buckets.map((b) => b.name).join(", ")}.`,
      "BUCKET_NOT_FOUND"
    );
  }
  return match;
}

async function resolveContactIdentifier(orgId: string, raw: string): Promise<{ identifier: string; label: string }> {
  const value = raw.trim();
  if (!value) throw new McpToolError("Who should I send it to?", "MISSING_RECIPIENT");

  const contacts = await listContacts(orgId);
  const q = value.toLowerCase().replace(/^@/, "");
  const exact = contacts.filter((c) => c.displayName.toLowerCase() === q);
  const partial =
    exact.length > 0
      ? exact
      : contacts.filter((c) => c.displayName.toLowerCase().includes(q) || c.identifier.toLowerCase().includes(q));

  if (partial.length === 1) {
    return { identifier: partial[0].identifier, label: partial[0].displayName };
  }
  if (partial.length > 1) {
    throw new McpToolError(
      `Several contacts match "${value}": ${partial.map((c) => c.displayName).join(", ")}. Which one?`,
      "AMBIGUOUS_CONTACT"
    );
  }

  // Explicit wallet address / username: hand it to the normal resolver.
  try {
    const resolved = await resolve(value);
    return {
      identifier: value,
      label: resolved.displayName ?? resolved.username ?? truncateAddress(resolved.address),
    };
  } catch (err) {
    if (err instanceof ResolverError) {
      throw new McpToolError(
        `I couldn't find a contact or wallet called "${value}". Save them as a contact, or give me a @username or 0x address.`,
        "RECIPIENT_NOT_FOUND"
      );
    }
    throw err;
  }
}

async function resolveBank(bankName: string) {
  const banks = await listPajBanks();
  const q = bankName.trim().toLowerCase().replace(/\s+/g, " ");
  const exact = banks.filter((b) => b.name.toLowerCase() === q);
  const starts = exact.length ? exact : banks.filter((b) => b.name.toLowerCase().startsWith(q));
  const contains = starts.length ? starts : banks.filter((b) => b.name.toLowerCase().includes(q));
  if (contains.length === 0) {
    throw new McpToolError(
      `I couldn't find a Nigerian bank called "${bankName}". Try a shorter name, e.g. Opay, GTBank, Access.`,
      "BANK_NOT_FOUND"
    );
  }
  if (contains.length > 1) {
    // Prefer the shortest name (usually the brand) when several contain the query.
    return [...contains].sort((a, b) => a.name.length - b.name.length)[0];
  }
  return contains[0];
}

function invoiceBlock(
  invoice: {
    id: string;
    recipientIdentifier: string;
    recipientEmail: string | null;
    total: bigint;
    currency: string;
    status: InvoiceStatus;
    dueDate: Date;
    lineItems: unknown;
  },
  baseUrl: string
): Extract<ChatBlock, { kind: "invoice" }> {
  return {
    kind: "invoice",
    id: invoice.id,
    recipientIdentifier: invoice.recipientIdentifier,
    recipientEmail: invoice.recipientEmail,
    total: money(invoice.total),
    currency: invoice.currency,
    status: invoice.status,
    dueDate: invoice.dueDate.toISOString(),
    description: invoiceDescription(invoice.lineItems),
    link: `/invoices/${invoice.id}`,
    publicUrl: `${baseUrl}/invoices/pay/${invoice.id}`,
  };
}

// ── read tools ────────────────────────────────────────────────────────────

const getWalletOverview = defineTool({
  name: "get_wallet_overview",
  description: "Show the org's buckets, their USDC balances, and the total balance.",
  kind: "read",
  inputSchema: { type: "object", properties: {} },
  schema: emptyArgs,
  run: async (ctx) => {
    const buckets = await listBucketsWithBalances(ctx.orgId, { includeSparkline: false });
    const total = buckets.reduce((sum, b) => sum + toSmallestUnit(b.balance), 0n);
    return {
      summary: `Total balance is ${money(total)} USDC across ${buckets.length} bucket${buckets.length === 1 ? "" : "s"}.`,
      data: {
        kind: "wallet",
        total: money(total),
        buckets: buckets.map((b) => ({ id: b.id, name: b.name, balance: b.balance })),
        link: "/wallet",
      },
      link: "/wallet",
    };
  },
});

const listContactsTool = defineTool({
  name: "list_contacts",
  description: "List saved contacts in the org's address book, optionally filtered by name.",
  kind: "read",
  inputSchema: {
    type: "object",
    properties: { query: { type: "string" }, limit: { type: "number" } },
  },
  schema: z.object({ query: z.string().optional(), limit: z.number().int().min(1).max(100).optional() }),
  run: async (ctx, args) => {
    const contacts = await listContacts(ctx.orgId);
    const q = args.query?.trim().toLowerCase();
    const filtered = (q
      ? contacts.filter(
          (c) =>
            c.displayName.toLowerCase().includes(q) || c.identifier.toLowerCase().includes(q)
        )
      : contacts
    ).slice(0, args.limit ?? 50);
    return {
      summary:
        filtered.length === 0
          ? "No matching contacts."
          : `Found ${filtered.length} contact${filtered.length === 1 ? "" : "s"}.`,
      data: {
        kind: "contacts",
        contacts: filtered.map((c) => ({
          id: c.id,
          displayName: c.displayName,
          identifier: c.identifierType === "ADDRESS" ? truncateAddress(c.identifier) : c.identifier,
          identifierType: c.identifierType,
          lastPaidAt: c.lastPaidAt?.toISOString() ?? null,
        })),
        link: "/contacts",
      },
      link: "/contacts",
    };
  },
});

const listInvoicesTool = defineTool({
  name: "list_invoices",
  description: "List invoices, optionally filtered by status (DRAFT, SENT, VIEWED, PAID, OVERDUE, VOID).",
  kind: "read",
  inputSchema: {
    type: "object",
    properties: {
      status: {
        type: "string",
        enum: ["DRAFT", "SENT", "VIEWED", "PAID", "OVERDUE", "VOID"],
      },
      limit: { type: "number" },
    },
  },
  schema: z.object({
    status: z.enum(["DRAFT", "SENT", "VIEWED", "PAID", "OVERDUE", "VOID"]).optional(),
    limit: z.number().int().min(1).max(100).optional(),
  }),
  run: async (ctx, args) => {
    const invoices = (await listInvoices(ctx.orgId, { status: args.status as InvoiceStatus | undefined })).slice(
      0,
      args.limit ?? 25
    );
    return {
      summary:
        invoices.length === 0
          ? "No invoices found."
          : `Found ${invoices.length} invoice${invoices.length === 1 ? "" : "s"}.`,
      data: {
        kind: "invoice_list",
        invoices: invoices.map((i) => ({
          id: i.id,
          recipientIdentifier: i.recipientIdentifier,
          total: money(i.total),
          currency: i.currency,
          status: i.status,
          dueDate: i.dueDate.toISOString(),
          createdAt: i.createdAt.toISOString(),
        })),
        link: "/invoices",
      },
      link: "/invoices",
    };
  },
});

const getInvoiceTool = defineTool({
  name: "get_invoice",
  description: "Get full details and timeline for one invoice by its id.",
  kind: "read",
  inputSchema: { type: "object", properties: { invoiceId: { type: "string" } }, required: ["invoiceId"] },
  schema: z.object({ invoiceId: z.string().min(1) }),
  run: async (ctx, args, options) => {
    const invoice = await getInvoice(ctx.orgId, args.invoiceId);
    return {
      summary: `Invoice for ${invoice.recipientIdentifier}: ${money(invoice.total)} ${invoice.currency}, ${invoice.status.toLowerCase()}.`,
      data: invoiceBlock(invoice, options.baseUrl ?? ""),
      link: `/invoices/${invoice.id}`,
    };
  },
});

const listPaymentLinksTool = defineTool({
  name: "list_payment_links",
  description: "List payment links, optionally filtered by status (ACTIVE, PAUSED, EXPIRED).",
  kind: "read",
  inputSchema: {
    type: "object",
    properties: {
      status: { type: "string", enum: ["ACTIVE", "PAUSED", "EXPIRED"] },
      limit: { type: "number" },
    },
  },
  schema: z.object({
    status: z.enum(["ACTIVE", "PAUSED", "EXPIRED"]).optional(),
    limit: z.number().int().min(1).max(100).optional(),
  }),
  run: async (ctx, args, options) => {
    const baseUrl = options.baseUrl ?? "";
    const links = (await listPaymentLinks(ctx.orgId, { status: args.status as PaymentLinkStatus | undefined })).slice(
      0,
      args.limit ?? 25
    );
    return {
      summary:
        links.length === 0
          ? "No payment links found."
          : `Found ${links.length} payment link${links.length === 1 ? "" : "s"}.`,
      data: {
        kind: "payment_link_list",
        links: links.map((l) => ({
          id: l.id,
          slug: l.slug,
          type: l.type,
          amount: l.amount === null ? null : money(l.amount),
          description: l.description,
          status: l.status,
          useCount: l.useCount,
          collected: money(l.collected),
          url: `${baseUrl}/pay/${l.slug}`,
        })),
        link: "/payment-links",
      },
      link: "/payment-links",
    };
  },
});

const getPaymentLinkTool = defineTool({
  name: "get_payment_link",
  description: "Get one payment link with its usage details, by id or slug.",
  kind: "read",
  inputSchema: {
    type: "object",
    properties: {
      paymentLinkId: { type: "string" },
      slug: { type: "string" },
    },
  },
  schema: z.object({ paymentLinkId: z.string().optional(), slug: z.string().optional() }),
  run: async (ctx, args, options) => {
    let id = args.paymentLinkId;
    if (!id && args.slug) {
      const found = await prisma.paymentLink.findFirst({
        where: { orgId: ctx.orgId, slug: args.slug },
        select: { id: true },
      });
      id = found?.id;
    }
    if (!id) throw new McpToolError("Which payment link?", "MISSING_PAYMENT_LINK");
    const { link, confirmedPaymentCount, totalCollected } = await getPaymentLinkWithUsage(ctx.orgId, id);
    return {
      summary: `Payment link ${link.status.toLowerCase()} — ${confirmedPaymentCount} payment${confirmedPaymentCount === 1 ? "" : "s"}, ${money(totalCollected)} USDC collected.`,
      data: {
        kind: "payment_link",
        id: link.id,
        slug: link.slug,
        url: `${options.baseUrl ?? ""}/pay/${link.slug}`,
        type: link.type,
        amount: link.amount === null ? null : money(link.amount),
        description: link.description,
        status: link.status,
        link: `/payment-links/${link.id}`,
      },
      link: `/payment-links/${link.id}`,
    };
  },
});

const listBankAccountsTool = defineTool({
  name: "list_bank_accounts",
  description: "List saved Nigerian bank beneficiaries.",
  kind: "read",
  inputSchema: { type: "object", properties: {} },
  schema: emptyArgs,
  run: async (ctx) => {
    const accounts = await listPajBankAccounts(ctx.orgId);
    return {
      summary:
        accounts.length === 0
          ? "No saved bank beneficiaries yet."
          : `You have ${accounts.length} saved bank beneficiar${accounts.length === 1 ? "y" : "ies"}.`,
      data: {
        kind: "bank_accounts",
        accounts: accounts.map((a) => ({
          id: a.id,
          bankName: a.bankName,
          accountName: a.accountName,
          accountNumberMasked: maskAccount(a.accountNumber) ?? "",
        })),
        link: "/wallet/ramp",
      },
      link: "/wallet/ramp",
    };
  },
});

const getTransferHistory = defineTool({
  name: "get_transfer_history",
  description:
    "List transfer history with detailed status, amount, counterparty, memo, hash and timestamps. Use for questions about specific payments.",
  kind: "read",
  inputSchema: {
    type: "object",
    properties: {
      direction: { type: "string", enum: ["IN", "OUT"] },
      counterparty: { type: "string" },
      status: { type: "string", enum: ["PENDING", "CONFIRMED", "FAILED"] },
      period: {
        type: "string",
        enum: [
          "today",
          "yesterday",
          "last_7_days",
          "last_30_days",
          "this_month",
          "last_month",
          "this_year",
          "all_time",
        ],
      },
      from: { type: "string" },
      to: { type: "string" },
      limit: { type: "number" },
    },
  },
  schema: z.object({
    direction: directionSchema,
    counterparty: z.string().optional(),
    status: z.enum(["PENDING", "CONFIRMED", "FAILED"]).optional(),
    period: periodSchema,
    from: z.string().optional(),
    to: z.string().optional(),
    limit: z.number().int().min(1).max(100).optional(),
  }),
  run: async (ctx, args) => {
    const wallets = await prisma.wallet.findMany({ where: { orgId: ctx.orgId }, select: { id: true } });
    if (wallets.length === 0) {
      return {
        summary: "No wallet transfers yet — create a wallet first.",
        data: { kind: "transfer_history", transactions: [], count: 0, totalIn: "0", totalOut: "0", link: "/wallet/transfers" },
        link: "/wallet/transfers",
      };
    }

    const range = periodRange(args.period, args.from, args.to);
    const where = {
      walletId: { in: wallets.map((w) => w.id) },
      ...(args.direction ? { direction: args.direction } : {}),
      ...(args.status ? { status: args.status } : {}),
      ...(Object.keys(range).length ? { createdAt: range } : {}),
      ...(args.counterparty
        ? {
            OR: [
              { counterpartyAddress: { contains: args.counterparty, mode: "insensitive" as const } },
              { memo: { contains: args.counterparty, mode: "insensitive" as const } },
            ],
          }
        : {}),
    };

    const [transactions, inAgg, outAgg] = await Promise.all([
      prisma.onchainTransaction.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: args.limit ?? 25,
      }),
      prisma.onchainTransaction.aggregate({
        where: { ...where, direction: "IN", status: "CONFIRMED" },
        _sum: { amount: true },
      }),
      prisma.onchainTransaction.aggregate({
        where: { ...where, direction: "OUT", status: "CONFIRMED" },
        _sum: { amount: true },
      }),
    ]);

    const totalIn = money(inAgg._sum.amount ?? 0n);
    const totalOut = money(outAgg._sum.amount ?? 0n);
    return {
      summary:
        transactions.length === 0
          ? "No transfers matched that."
          : `${transactions.length} transfer${transactions.length === 1 ? "" : "s"} — ${totalIn} USDC in, ${totalOut} USDC out.`,
      data: {
        kind: "transfer_history",
        transactions: transactions.map((t) => ({
          id: t.id,
          direction: t.direction,
          status: t.status,
          amount: money(t.amount),
          counterpartyAddress: t.counterpartyAddress,
          chain: t.chain,
          txHash: t.txHash,
          memo: t.memo,
          referenceType: t.referenceType,
          referenceId: t.referenceId,
          createdAt: t.createdAt.toISOString(),
          confirmedAt: t.confirmedAt?.toISOString() ?? null,
          explorerUrl: explorerFor(t),
        })),
        count: transactions.length,
        totalIn,
        totalOut,
        link: "/wallet/transfers",
      },
      link: "/wallet/transfers",
    };
  },
});

function bucketKey(date: Date, groupBy: "day" | "week" | "month"): string {
  if (groupBy === "month") return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
  if (groupBy === "week") {
    const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
    const day = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() - day + 1);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
  }
  return date.toISOString().slice(0, 10);
}

const getTransferStats = defineTool({
  name: "get_transfer_stats",
  description:
    "Aggregate transfer history into chart-ready totals and a time series. Use whenever the user asks to plot, chart, visualise, compare or summarise spending over time.",
  kind: "read",
  inputSchema: {
    type: "object",
    properties: {
      period: {
        type: "string",
        enum: [
          "today",
          "yesterday",
          "last_7_days",
          "last_30_days",
          "this_month",
          "last_month",
          "this_year",
          "all_time",
        ],
      },
      from: { type: "string" },
      to: { type: "string" },
      groupBy: { type: "string", enum: ["day", "week", "month"] },
      direction: { type: "string", enum: ["IN", "OUT"] },
      counterparty: { type: "string" },
    },
  },
  schema: z.object({
    period: periodSchema,
    from: z.string().optional(),
    to: z.string().optional(),
    groupBy: z.enum(["day", "week", "month"]).optional(),
    direction: directionSchema,
    counterparty: z.string().optional(),
  }),
  run: async (ctx, args) => {
    const wallets = await prisma.wallet.findMany({ where: { orgId: ctx.orgId }, select: { id: true } });
    if (wallets.length === 0) {
      throw new McpToolError("No wallet yet — create a wallet before plotting transfers.", "NO_WALLET");
    }

    const range = periodRange(args.period, args.from, args.to);
    const where = {
      walletId: { in: wallets.map((w) => w.id) },
      status: "CONFIRMED" as const,
      ...(args.direction ? { direction: args.direction } : {}),
      ...(Object.keys(range).length ? { createdAt: range } : {}),
      ...(args.counterparty
        ? {
            OR: [
              { counterpartyAddress: { contains: args.counterparty, mode: "insensitive" as const } },
              { memo: { contains: args.counterparty, mode: "insensitive" as const } },
            ],
          }
        : {}),
    };

    const transactions = await prisma.onchainTransaction.findMany({
      where,
      orderBy: { createdAt: "asc" },
      take: 5000,
      select: { amount: true, direction: true, counterpartyAddress: true, createdAt: true },
    });

    const groupBy =
      args.groupBy ?? (args.period === "this_year" || args.period === "all_time" ? "month" : "day");
    const buckets = new Map<string, { in: number; out: number }>();
    let totalIn = 0n;
    let totalOut = 0n;

    for (const tx of transactions) {
      const key = bucketKey(tx.createdAt, groupBy);
      const entry = buckets.get(key) ?? { in: 0, out: 0 };
      const value = Number(tx.amount) / 1_000_000;
      if (tx.direction === "IN") {
        entry.in += value;
        totalIn += tx.amount;
      } else {
        entry.out += value;
        totalOut += tx.amount;
      }
      buckets.set(key, entry);
    }

    const labels = [...buckets.keys()].sort();
    const series =
      args.direction === "IN"
        ? [{ name: "Received", values: labels.map((k) => buckets.get(k)?.in ?? 0) }]
        : args.direction === "OUT"
          ? [{ name: "Sent", values: labels.map((k) => buckets.get(k)?.out ?? 0) }]
          : [
              { name: "Sent", values: labels.map((k) => buckets.get(k)?.out ?? 0) },
              { name: "Received", values: labels.map((k) => buckets.get(k)?.in ?? 0) },
            ];

    const net = totalIn - totalOut;
    return {
      summary:
        args.direction === "IN"
          ? `${transactions.length} confirmed incoming transfers totalling ${money(totalIn)} USDC.`
          : args.direction === "OUT"
            ? `${transactions.length} confirmed outgoing transfers totalling ${money(totalOut)} USDC.`
            : `${transactions.length} confirmed transfers. Sent ${money(totalOut)} USDC, received ${money(totalIn)} USDC, net ${net < 0n ? "-" : ""}${money(net < 0n ? -net : net)} USDC.`,
      data: {
        kind: "transfer_history",
        transactions: [],
        count: transactions.length,
        totalIn: money(totalIn),
        totalOut: money(totalOut),
        link: "/wallet/transfers",
      },
      chart: {
        type: "bar",
        title: `Transfers by ${groupBy}`,
        labels,
        series,
        valuePrefix: "$",
      },
      link: "/wallet/transfers",
    };
  },
});

// ── write tools ───────────────────────────────────────────────────────────

const sendMoney = defineTool({
  name: "send_money",
  description:
    "Send USDC to a saved contact, @username, or 0x wallet address. Amount is a USDC decimal string.",
  kind: "write",
  inputSchema: {
    type: "object",
    properties: {
      to: { type: "string", description: "Contact display name, @username, or 0x address" },
      amount: { type: "string" },
      from: { type: "string", description: "Bucket name or id (optional)" },
      memo: { type: "string" },
    },
    required: ["to", "amount"],
  },
  schema: z.object({
    to: z.string().min(1),
    amount: amountSchema,
    from: z.string().optional(),
    memo: z.string().max(500).optional(),
  }),
  run: async (ctx, args, options) => {
    const bucket = await resolveBucket(ctx.orgId, args.from);
    if (!bucket.wallet) throw new McpToolError("Create a wallet before sending payments.", "NO_WALLET");
    const recipient = await resolveContactIdentifier(ctx.orgId, args.to);

    const amountSmallest = toSmallestUnit(args.amount);
    const balance = await getBalance(bucket.id);
    if (balance < amountSmallest) {
      throw new McpToolError(
        `${bucket.name} has ${money(balance)} USDC available — not enough for ${args.amount} USDC.`,
        "INSUFFICIENT_BALANCE"
      );
    }

    const result = await sendPayment({
      orgId: ctx.orgId,
      fromLedgerAccountId: bucket.id,
      toIdentifier: recipient.identifier,
      amount: args.amount,
      memo: args.memo,
      referenceType: "ONCHAIN_TX",
      referenceId: nanoid(),
      idempotencyKey: options.idempotencyKey ?? `chat-${randomUUID()}`,
    });

    const tx = await prisma.onchainTransaction.findUnique({ where: { id: result.onchainTransactionId } });
    return {
      summary: `Sent ${result.amount} USDC to ${result.toDisplayName ?? recipient.label}.`,
      data: {
        kind: "transfer",
        amount: result.amount,
        to: result.toDisplayName ?? recipient.label,
        txHash: tx?.txHash ?? result.circleTransactionId ?? null,
        explorerUrl: tx ? explorerFor(tx) : null,
        chain: tx?.chain ?? bucket.wallet.chain,
        memo: args.memo ?? null,
        createdAt: (tx?.createdAt ?? new Date()).toISOString(),
        link: "/wallet/transfers",
      },
      link: "/wallet/transfers",
    };
  },
});

const sendToBank = defineTool({
  name: "send_to_bank",
  description:
    "Send USDC to a Nigerian bank account. Provide the 10-digit account number and bank name (e.g. Opay, GTBank). The account is verified and paid out as naira.",
  kind: "write",
  inputSchema: {
    type: "object",
    properties: {
      accountNumber: { type: "string", description: "10-digit Nigerian account number" },
      bankName: { type: "string", description: "Bank name, e.g. Opay, GTBank, Access" },
      amount: { type: "string", description: "USDC amount to cash out" },
      from: { type: "string" },
      memo: { type: "string" },
    },
    required: ["accountNumber", "bankName", "amount"],
  },
  schema: z.object({
    accountNumber: z.string().regex(/^\d{10}$/, "Use a 10-digit Nigerian account number."),
    bankName: z.string().min(1),
    amount: amountSchema,
    from: z.string().optional(),
    memo: z.string().max(500).optional(),
  }),
  run: async (ctx, args, options) => {
    const bucket = await resolveBucket(ctx.orgId, args.from);
    const amountSmallest = toSmallestUnit(args.amount);
    const balance = await getBalance(bucket.id);
    if (balance < amountSmallest) {
      throw new McpToolError(
        `${bucket.name} has ${money(balance)} USDC available — not enough for ${args.amount} USDC.`,
        "INSUFFICIENT_BALANCE"
      );
    }
    const bank = await resolveBank(args.bankName);

    const saved = await prisma.pajBankAccount.findFirst({
      where: { orgId: ctx.orgId, bankCode: bank.code, accountNumber: args.accountNumber },
    });
    const beneficiary = saved ?? (await registerPajBankAccount({
      orgId: ctx.orgId,
      bankCode: bank.code,
      accountNumber: args.accountNumber,
    }));

    const order = await createOfframpOrder({
      orgId: ctx.orgId,
      fromLedgerAccountId: bucket.id,
      bankAccountId: beneficiary.id,
      amount: args.amount,
      memo: args.memo,
      idempotencyKey: options.idempotencyKey ?? `chat-${randomUUID()}`,
    });

    return {
      summary: `Sent ${args.amount} USDC to ${order.accountName ?? "the account"} at ${order.bankName ?? bank.name}; payout is processing.`,
      data: {
        kind: "bank_transfer",
        amount: order.tokenAmount ?? args.amount,
        fiatAmount: order.fiatAmount,
        rate: order.rate,
        bankName: order.bankName ?? bank.name,
        accountName: order.accountName ?? beneficiary.accountName,
        accountNumberMasked: maskAccount(order.accountNumber ?? args.accountNumber),
        status: order.status,
        orderId: order.id,
        link: "/wallet/ramp",
      },
      link: "/wallet/ramp",
    };
  },
});

const createInvoiceTool = defineTool({
  name: "create_invoice",
  description:
    "Create an invoice for a recipient, and optionally send it immediately. Requires an amount. Recipient can be a contact name, email, username, or address.",
  kind: "write",
  inputSchema: {
    type: "object",
    properties: {
      recipientName: { type: "string" },
      recipientEmail: { type: "string" },
      recipientIdentifier: { type: "string" },
      amount: { type: "string" },
      description: { type: "string" },
      dueInDays: { type: "number" },
      send: { type: "boolean" },
    },
    required: ["amount"],
  },
  schema: z.object({
    recipientName: z.string().optional(),
    recipientEmail: z.string().email().optional(),
    recipientIdentifier: z.string().optional(),
    amount: amountSchema,
    description: z.string().max(500).optional(),
    dueInDays: z.number().int().min(0).max(365).optional(),
    send: z.boolean().optional(),
  }),
  run: async (ctx, args, options) => {
    const baseUrl = options.baseUrl ?? "";
    let identifier = args.recipientIdentifier?.trim();
    let label = args.recipientName?.trim() || identifier || args.recipientEmail;

    if (!identifier && args.recipientEmail) identifier = args.recipientEmail;
    if (!identifier && args.recipientName) {
      const contact = await resolveContactIdentifier(ctx.orgId, args.recipientName);
      identifier = contact.identifier;
      label = contact.label;
    }
    if (!identifier) {
      throw new McpToolError("Who should the invoice be for? I need a name, email, username, or address.", "MISSING_RECIPIENT");
    }

    const dueDate = new Date(Date.now() + (args.dueInDays ?? 7) * 24 * 60 * 60 * 1000);
    const invoice = await createInvoice({
      orgId: ctx.orgId,
      recipientIdentifier: identifier,
      recipientEmail: args.recipientEmail,
      lineItems: [
        {
          description: args.description?.trim() || `Invoice for ${label ?? identifier}`,
          quantity: "1",
          unitPrice: args.amount,
        },
      ],
      dueDate: dueDate.toISOString(),
    });

    const finalInvoice = args.send ? await sendInvoice(ctx.orgId, invoice.id, baseUrl) : invoice;
    return {
      summary: `${args.send ? "Created and sent" : "Created"} invoice ${finalInvoice.id.slice(0, 8)} for ${money(finalInvoice.total)} USDC to ${label ?? identifier}.`,
      data: invoiceBlock(finalInvoice, baseUrl),
      link: `/invoices/${finalInvoice.id}`,
    };
  },
});

const sendInvoiceTool = defineTool({
  name: "send_invoice",
  description: "Send an existing DRAFT invoice by its id.",
  kind: "write",
  inputSchema: { type: "object", properties: { invoiceId: { type: "string" } }, required: ["invoiceId"] },
  schema: z.object({ invoiceId: z.string().min(1) }),
  run: async (ctx, args, options) => {
    const baseUrl = options.baseUrl ?? "";
    await getInvoice(ctx.orgId, args.invoiceId); // ownership check
    const invoice = await sendInvoice(ctx.orgId, args.invoiceId, baseUrl);
    return {
      summary: `Sent invoice ${invoice.id.slice(0, 8)} to ${invoice.recipientIdentifier}.`,
      data: invoiceBlock(invoice, baseUrl),
      link: `/invoices/${invoice.id}`,
    };
  },
});

const createPaymentLinkTool = defineTool({
  name: "create_payment_link",
  description:
    "Create a shareable payment link. Give an amount for a fixed-amount link, or omit it for an open-amount link.",
  kind: "write",
  inputSchema: {
    type: "object",
    properties: {
      amount: { type: "string" },
      description: { type: "string" },
      expiresInDays: { type: "number" },
      receivingAccount: { type: "string", description: "Bucket name or id (optional)" },
    },
  },
  schema: z.object({
    amount: amountSchema.optional(),
    description: z.string().max(500).optional(),
    expiresInDays: z.number().int().min(1).max(365).optional(),
    receivingAccount: z.string().optional(),
  }),
  run: async (ctx, args, options) => {
    const bucket = await resolveBucket(ctx.orgId, args.receivingAccount);
    const type = args.amount ? "FIXED_AMOUNT" : "OPEN_AMOUNT";
    const expiresAt = args.expiresInDays
      ? new Date(Date.now() + args.expiresInDays * 24 * 60 * 60 * 1000).toISOString()
      : undefined;
    const link = await createPaymentLink({
      orgId: ctx.orgId,
      type,
      amount: args.amount,
      description: args.description,
      expiresAt,
      receivingLedgerAccountId: bucket.id,
    });
    return {
      summary: `Created ${type === "FIXED_AMOUNT" ? `a ${args.amount} USDC` : "an open-amount"} payment link.`,
      data: {
        kind: "payment_link",
        id: link.id,
        slug: link.slug,
        url: `${options.baseUrl ?? ""}/pay/${link.slug}`,
        type: link.type,
        amount: link.amount === null ? null : money(link.amount),
        description: link.description,
        status: link.status,
        link: `/payment-links/${link.id}`,
      },
      link: `/payment-links/${link.id}`,
    };
  },
});

const voidInvoiceTool = defineTool({
  name: "void_invoice",
  description: "Void an unpaid invoice by id.",
  kind: "write",
  inputSchema: { type: "object", properties: { invoiceId: { type: "string" } }, required: ["invoiceId"] },
  schema: z.object({ invoiceId: z.string().min(1) }),
  run: async (ctx, args, options) => {
    const invoice = await voidInvoice(ctx.orgId, args.invoiceId);
    return {
      summary: `Voided invoice ${invoice.id.slice(0, 8)} for ${invoice.recipientIdentifier}.`,
      data: invoiceBlock(invoice, options.baseUrl ?? ""),
      link: `/invoices/${invoice.id}`,
    };
  },
});

const pausePaymentLinkTool = defineTool({
  name: "pause_payment_link",
  description: "Pause an active payment link by id.",
  kind: "write",
  inputSchema: { type: "object", properties: { paymentLinkId: { type: "string" } }, required: ["paymentLinkId"] },
  schema: z.object({ paymentLinkId: z.string().min(1) }),
  run: async (ctx, args, options) => {
    const link = await pausePaymentLink(ctx.orgId, args.paymentLinkId);
    return {
      summary: `Paused payment link /pay/${link.slug}.`,
      data: {
        kind: "payment_link",
        id: link.id,
        slug: link.slug,
        url: `${options.baseUrl ?? ""}/pay/${link.slug}`,
        type: link.type,
        amount: link.amount === null ? null : money(link.amount),
        description: link.description,
        status: link.status,
        link: `/payment-links/${link.id}`,
      },
      link: `/payment-links/${link.id}`,
    };
  },
});

const resumePaymentLinkTool = defineTool({
  name: "resume_payment_link",
  description: "Resume a paused payment link by id.",
  kind: "write",
  inputSchema: { type: "object", properties: { paymentLinkId: { type: "string" } }, required: ["paymentLinkId"] },
  schema: z.object({ paymentLinkId: z.string().min(1) }),
  run: async (ctx, args, options) => {
    const link = await resumePaymentLink(ctx.orgId, args.paymentLinkId);
    return {
      summary: `Resumed payment link /pay/${link.slug}.`,
      data: {
        kind: "payment_link",
        id: link.id,
        slug: link.slug,
        url: `${options.baseUrl ?? ""}/pay/${link.slug}`,
        type: link.type,
        amount: link.amount === null ? null : money(link.amount),
        description: link.description,
        status: link.status,
        link: `/payment-links/${link.id}`,
      },
      link: `/payment-links/${link.id}`,
    };
  },
});

export const MCP_TOOLS: McpTool[] = [
  getWalletOverview,
  listContactsTool,
  listInvoicesTool,
  getInvoiceTool,
  listPaymentLinksTool,
  getPaymentLinkTool,
  listBankAccountsTool,
  getTransferHistory,
  getTransferStats,
  sendMoney,
  sendToBank,
  createInvoiceTool,
  sendInvoiceTool,
  createPaymentLinkTool,
  voidInvoiceTool,
  pausePaymentLinkTool,
  resumePaymentLinkTool,
];

export const MCP_TOOLS_BY_NAME = new Map(MCP_TOOLS.map((tool) => [tool.name, tool]));

export function toolRequiresConfirmation(name: string): boolean {
  return MCP_TOOLS_BY_NAME.get(name)?.kind === "write";
}

export function findTool(name: string): McpTool | undefined {
  return MCP_TOOLS_BY_NAME.get(name);
}

export function serializeTool(tool: McpTool) {
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
    annotations: {
      readOnlyHint: tool.kind === "read",
      destructiveHint: false,
      idempotentHint: tool.kind === "read",
    },
  };
}

export async function runTool(
  ctx: McpContext,
  name: string,
  rawArgs: unknown,
  options: McpCallOptions = {}
): Promise<ToolResult> {
  const tool = findTool(name);
  if (!tool) throw new McpToolError(`Unknown tool "${name}".`, "UNKNOWN_TOOL");
  const parsed = tool.schema.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    throw new McpToolError(
      `Invalid arguments for ${name}: ${parsed.error.issues.map((i) => i.message).join("; ")}`,
      "INVALID_ARGUMENTS"
    );
  }
  try {
    return await tool.run(ctx, parsed.data, options);
  } catch (err) {
    if (err instanceof McpToolError) throw err;
    if (err instanceof SendPaymentError) throw new McpToolError(err.message, err.code);
    if (err instanceof ResolverError) throw new McpToolError(err.message, err.code);
    throw err;
  }
}
