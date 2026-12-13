// lib/chat/agent.ts
//
// Turns a wallet conversation into a validated multi-action plan using Groq.
// The model only chooses from the MCP tool catalog; it never talks to Circle,
// Paj, or Prisma directly. Every write action is returned to the UI for
// explicit confirmation before execution.
//
// Privacy: wallet addresses and 10-digit account numbers are replaced with
// opaque placeholders before any message leaves the server, then restored in
// the model's tool arguments after parsing. The model still gets the intent
// ("send to the account I typed") without seeing the raw identifier.

import { z } from "zod";
import { getGroqClient, GROQ_JSON_COMPLETION_DEFAULTS } from "@/lib/groq/client";
import { listBucketsWithBalances } from "@/lib/buckets/service";
import { listContacts } from "@/lib/contacts/service";
import { listPajBankAccounts } from "@/lib/paj/service";
import { MCP_TOOLS, findTool } from "@/lib/mcp/tools";
import type { ChatPendingAction } from "./types";

export interface ChatHistoryMessage {
  role: "user" | "assistant";
  content: string;
}

export interface AgentPlan {
  reply: string;
  actions: ChatPendingAction[];
}

export class ChatAgentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChatAgentError";
  }
}

const actionSchema = z.object({
  tool: z.string().min(1),
  args: z.record(z.string(), z.unknown()).optional(),
  summary: z.string().optional(),
});

const planSchema = z.object({
  reply: z.string().optional(),
  question: z.string().nullable().optional(),
  actions: z.array(actionSchema).optional(),
});

interface ChatContext {
  buckets: { name: string; balance: string }[];
  contacts: { displayName: string; identifierType: string }[];
  bankAccounts: { bankName: string; accountName: string; last4: string }[];
  todayIso: string;
}

async function buildContext(orgId: string): Promise<ChatContext> {
  const [buckets, contacts, bankAccounts] = await Promise.all([
    listBucketsWithBalances(orgId, { includeSparkline: false }),
    listContacts(orgId).catch(() => []),
    listPajBankAccounts(orgId).catch(() => []),
  ]);

  return {
    buckets: buckets.map((b) => ({ name: b.name, balance: b.balance })),
    contacts: contacts.map((c) => ({ displayName: c.displayName, identifierType: c.identifierType })),
    bankAccounts: bankAccounts.map((a) => ({
      bankName: a.bankName,
      accountName: a.accountName,
      last4: a.accountNumber.slice(-4),
    })),
    todayIso: new Date().toISOString(),
  };
}

function contextBlock(context: ChatContext): string {
  const buckets =
    context.buckets.length === 0
      ? "none"
      : context.buckets.map((b) => `- ${b.name}: ${b.balance} USDC`).join("\n");
  const contacts =
    context.contacts.length === 0
      ? "none"
      : context.contacts.map((c) => `- ${c.displayName} (${c.identifierType.toLowerCase()})`).join("\n");
  const banks =
    context.bankAccounts.length === 0
      ? "none"
      : context.bankAccounts
          .map((b) => `- ${b.accountName} at ${b.bankName} (account ending ${b.last4})`)
          .join("\n");

  return `Current date/time (UTC): ${context.todayIso}

Buckets:
${buckets}

Saved contacts:
${contacts}

Saved Nigerian bank beneficiaries:
${banks}`;
}

function toolCatalog(): string {
  return JSON.stringify(
    MCP_TOOLS.map((tool) => ({
      name: tool.name,
      kind: tool.kind,
      description: tool.description,
      inputSchema: tool.inputSchema,
    })),
    null,
    0
  );
}

const SYSTEM_PROMPT = `You are Comparta's wallet assistant inside a business money app. You understand messy, informal instructions and turn them into precise actions.

You may ONLY use the tools in the CATALOG. Never invent a tool, a recipient, an amount, an account number, a wallet address, or an id.

Return ONE JSON object with exactly this shape:
{
  "reply": "short, friendly response shown to the user (plain text, light markdown allowed)",
  "question": null or "one concise follow-up question if required information is missing",
  "actions": [
    { "tool": "<catalog tool name>", "args": { ... }, "summary": "one-line human-readable description of what will happen" }
  ]
}

Core rules:
1. Split multi-part requests into multiple actions. Example: "create an invoice for a@b.com and send it, then send $10 to David" => create_invoice (send=true) + send_money.
2. If a required value is missing for an action, leave that action out and ask exactly ONE concise question about it. Still return any OTHER fully-specified actions — never invent the missing value.
3. Never guess a contact's wallet address. For a name, pass the name in "to" (send_money) or "recipientName" (create_invoice); the tool resolves it. If the user gives a @username or 0x address, pass it verbatim.
4. Nigerian bank transfers: use send_to_bank. accountNumber is the 10-digit number, bankName is the bank brand (e.g. Opay, GTBank, Access). Amount is USDC to cash out.
5. Invoice "send it" / "and send" / "send the invoice" => create_invoice with send: true. A draft request => send: false.
6. All monetary amounts are decimal USDC strings with no symbols: $10 => "10", 10.50 dollars => "10.50". Never include commas.
7. Dates: compute explicit dates from the current UTC time. For invoices, use dueInDays when the user gives a relative due date ("net 7", "due in a week"); default 7 when unspecified.
8. "from X" chooses a bucket. If no bucket is named, omit "from" and the first/default bucket is used.
9. Use get_transfer_history for specific payments/details. Use get_transfer_stats whenever the user asks to plot, chart, graph, compare, or summarise totals over time.
10. Read-only tools are executed immediately. Write tools are shown to the user for confirmation; never claim a write has happened in this step. Use future tense in "reply" for pending writes ("I'll send…").
11. If the user refers to something ambiguous (two Davids, several banks), ask which one.
12. Tokens like [[ADDRESS_1]] and [[ACCOUNT_1]] are sensitive values the user typed. If present, copy the exact token into the relevant tool argument. Never alter or explain the token.
13. Keep "reply" under 3 sentences. The UI renders rich result cards separately, so do not repeat card data in prose.

Examples:
- "send $2 to 9037283906 Opay" => send_to_bank { accountNumber: "9037283906", bankName: "Opay", amount: "2" }
- "send 10 to David" => send_money { to: "David", amount: "10" }
- "how much did I send last month? chart it" => get_transfer_stats { period: "last_month", groupBy: "day" }
- "show my last 5 transfers to David" => get_transfer_history { counterparty: "David", limit: 5 }`;

const ADDRESS_RE = /0x[a-fA-F0-9]{40}/g;
const ACCOUNT_RE = /\b\d{10}\b/g;

function redactSensitive(text: string, replacements: Map<string, string>): string {
  let next = text.replace(ADDRESS_RE, (match) => {
    const token = `[[ADDRESS_${replacements.size + 1}]]`;
    replacements.set(token, match);
    return token;
  });
  next = next.replace(ACCOUNT_RE, (match) => {
    const token = `[[ACCOUNT_${replacements.size + 1}]]`;
    replacements.set(token, match);
    return token;
  });
  return next;
}

function restoreSensitive(value: unknown, replacements: Map<string, string>): unknown {
  if (typeof value === "string") {
    let next = value;
    for (const [token, original] of replacements) next = next.split(token).join(original);
    return next;
  }
  if (Array.isArray(value)) return value.map((item) => restoreSensitive(item, replacements));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        key,
        restoreSensitive(item, replacements),
      ])
    );
  }
  return value;
}

function extractJson(raw: string): unknown {
  let text = raw.trim();
  if (text.startsWith("```")) {
    text = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  }
  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first === -1 || last === -1 || last <= first) return null;
  return JSON.parse(text.slice(first, last + 1));
}

function fallbackSummary(action: ChatPendingAction): string {
  const args = action.args as Record<string, unknown>;
  const amount = typeof args.amount === "string" ? `${args.amount} USDC` : "";
  switch (action.tool) {
    case "send_money":
      return `Send ${amount} to ${String(args.to ?? "recipient")}`;
    case "send_to_bank":
      return `Send ${amount} to ${String(args.bankName ?? "bank")} ${String(args.accountNumber ?? "")}`;
    case "create_invoice":
      return `${args.send ? "Create and send" : "Create"} an invoice${amount ? ` for ${amount}` : ""}`;
    case "send_invoice":
      return "Send the invoice";
    case "create_payment_link":
      return `Create ${amount ? `a ${amount}` : "an open-amount"} payment link`;
    case "void_invoice":
      return "Void the invoice";
    case "pause_payment_link":
      return "Pause the payment link";
    case "resume_payment_link":
      return "Resume the payment link";
    default:
      return action.tool.replaceAll("_", " ");
  }
}

export async function planChat(input: {
  orgId: string;
  messages: ChatHistoryMessage[];
}): Promise<AgentPlan> {
  const context = await buildContext(input.orgId);
  const replacements = new Map<string, string>();

  const history = input.messages.slice(-16).map((message) => ({
    role: message.role,
    content: redactSensitive(message.content, replacements),
  }));

  const system = `${SYSTEM_PROMPT}

CATALOG:
${toolCatalog()}

CONTEXT:
${contextBlock(context)}`;

  const groq = getGroqClient();
  let lastError: unknown = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const completion = await groq.chat.completions.create({
        ...GROQ_JSON_COMPLETION_DEFAULTS,
        temperature: 0.1,
        max_tokens: 1400,
        messages: [
          { role: "system", content: system },
          ...history,
          ...(attempt === 0
            ? []
            : [
                {
                  role: "system" as const,
                  content:
                    "Your previous response was not valid JSON. Return ONLY the JSON object. No markdown fences, no commentary.",
                },
              ]),
        ],
      });

      const raw = completion.choices[0]?.message?.content;
      if (!raw) throw new ChatAgentError("The assistant returned an empty response.");

      const parsed = planSchema.safeParse(extractJson(raw));
      if (!parsed.success) throw new ChatAgentError("The assistant returned an invalid plan.");

      const actions: ChatPendingAction[] = [];
      for (const action of parsed.data.actions ?? []) {
        if (!findTool(action.tool)) continue; // never execute a hallucinated tool
        const args = restoreSensitive(action.args ?? {}, replacements) as Record<string, unknown>;
        const clean: ChatPendingAction = {
          tool: action.tool,
          args,
          summary: action.summary?.trim() || "",
        };
        clean.summary = restoreSensitive(clean.summary || fallbackSummary(clean), replacements) as string;
        actions.push(clean);
      }

      const reply = parsed.data.question?.trim() || parsed.data.reply?.trim() || "";
      return {
        reply:
          reply ||
          (actions.length > 0
            ? "Here's what I've prepared."
            : "I couldn't turn that into a wallet action. Try naming an amount and a recipient."),
        actions,
      };
    } catch (err) {
      lastError = err;
    }
  }

  console.error("[chat] plan failed", lastError);
  throw new ChatAgentError(
    "I couldn't understand that. Try something like \"send $10 to David\" or \"show my transfers this month\"."
  );
}
