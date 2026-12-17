// app/api/chat/route.ts
//
// Two-phase wallet chat:
//   mode="plan"    -> interpret the conversation, run read-only tools, and
//                     return any write actions as a confirmation preview.
//   mode="execute" -> run the exact confirmed write actions, re-validating
//                     every argument, then return rich result cards.
//
// Writes never run in the plan phase. Money tools receive a deterministic
// idempotency key derived from confirmationId + action index, so a retried
// confirmation cannot double-send.

import { createHash, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth, UnauthenticatedError } from "@/lib/auth/kyb-gate";
import { planChat, ChatAgentError } from "@/lib/chat/agent";
import { callTool } from "@/lib/mcp/server";
import {
  ConfirmationError,
  createConfirmationToken,
  verifyConfirmationToken,
} from "@/lib/chat/confirmation";
import { findTool, toolRequiresConfirmation } from "@/lib/mcp/tools";
import {
  checkAndReserveIdempotencyKey,
  completeIdempotencyKey,
  DuplicateRequestError,
} from "@/lib/transfers/idempotency";
import type { ChatBlock, ChartSpec, ChatMessageDTO, ChatPendingAction } from "@/lib/chat/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const historyMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().min(1).max(4000),
});

const requestSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("plan"),
    messages: z.array(historyMessageSchema).min(1).max(30),
  }),
  z.object({
    mode: z.literal("execute"),
    confirmationId: z.string().min(1).max(100),
    /** Signed by the plan phase; the server executes only these actions. */
    confirmationToken: z.string().min(1).max(20_000),
  }),
]);

function publicBaseUrl(req: Request): string {
  const forwardedHost = req.headers.get("x-forwarded-host");
  const forwardedProto = req.headers.get("x-forwarded-proto");
  if (forwardedHost && forwardedProto) return `${forwardedProto}://${forwardedHost}`;
  return new URL(req.url).origin;
}

function assistantMessage(
  content: string,
  extra: {
    blocks?: ChatBlock[];
    chart?: ChartSpec;
    pending?: ChatPendingAction[];
    confirmationId?: string;
    confirmationToken?: string;
  } = {}
): ChatMessageDTO {
  return {
    id: randomUUID(),
    role: "assistant",
    content,
    ts: new Date().toISOString(),
    ...(extra.blocks?.length ? { blocks: extra.blocks } : {}),
    ...(extra.chart ? { chart: extra.chart } : {}),
    ...(extra.pending?.length ? { pending: extra.pending } : {}),
    ...(extra.confirmationId ? { confirmationId: extra.confirmationId } : {}),
    ...(extra.confirmationToken ? { confirmationToken: extra.confirmationToken } : {}),
  };
}

export async function POST(req: Request) {
  let ctx: { orgId: string; userId: string; role: string };
  try {
    ctx = await requireAuth();
  } catch (err) {
    if (err instanceof UnauthenticatedError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    throw err;
  }

  const body = await req.json().catch(() => null);
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid request", issues: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const baseUrl = publicBaseUrl(req);

  try {
    if (parsed.data.mode === "execute") {
      const payload = verifyConfirmationToken(parsed.data.confirmationToken, ctx.orgId);
      if (payload.confirmationId !== parsed.data.confirmationId) {
        throw new ConfirmationError("That confirmation is invalid.");
      }
      return await executeActions(ctx, payload.confirmationId, payload.actions, baseUrl);
    }
    return await planTurn(ctx, parsed.data.messages, baseUrl);
  } catch (err) {
    if (err instanceof ChatAgentError) {
      return NextResponse.json({ error: err.message }, { status: 422 });
    }
    if (err instanceof ConfirmationError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    if (err instanceof DuplicateRequestError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    console.error("[chat] request failed", err);
    return NextResponse.json(
      { error: "The assistant hit a problem. Please try again." },
      { status: 500 }
    );
  }
}

async function planTurn(
  ctx: { orgId: string; userId: string; role: string },
  messages: { role: "user" | "assistant"; content: string }[],
  baseUrl: string
) {
  const plan = await planChat({ orgId: ctx.orgId, userId: ctx.userId, messages });

  const readActions: ChatPendingAction[] = [];
  const writeActions: ChatPendingAction[] = [];
  for (const action of plan.actions) {
    if (toolRequiresConfirmation(action.tool)) writeActions.push(action);
    else readActions.push(action);
  }

  const blocks: ChatBlock[] = [];
  const charts: ChartSpec[] = [];
  const summaries: string[] = [];

  for (const action of readActions) {
    try {
      const result = await callTool(ctx, action.tool, action.args, { baseUrl });
      if (result.data) blocks.push(result.data);
      if (result.chart) charts.push(result.chart);
      if (result.summary) summaries.push(result.summary);
    } catch (err) {
      blocks.push({
        kind: "error",
        title: "Couldn't fetch that",
        message: err instanceof Error ? err.message : "The request failed.",
      });
    }
  }

  // Validate every write action before showing a confirmation. Invalid ones
  // are dropped and explained, so the user never confirms something that
  // cannot run.
  const validWrites: ChatPendingAction[] = [];
  const invalid: string[] = [];
  for (const action of writeActions) {
    const tool = findTool(action.tool);
    if (!tool) continue;
    const check = tool.schema.safeParse(action.args);
    if (check.success) validWrites.push(action);
    else {
      invalid.push(
        `${action.summary}: ${check.error.issues.map((issue) => issue.message).join(", ")}`
      );
    }
  }

  if (validWrites.length > 0) {
    const confirmationId = randomUUID();
    const confirmationToken = createConfirmationToken({
      orgId: ctx.orgId,
      confirmationId,
      actions: validWrites,
    });
    const intro = plan.reply.trim();
    const lines = validWrites.map((action, index) => `${index + 1}. ${action.summary}`);
    const content = [
      intro,
      invalid.length ? `I couldn't prepare: ${invalid.join("; ")}` : "",
      `Please review and confirm:\n${lines.join("\n")}`,
    ]
      .filter(Boolean)
      .join("\n\n");

    return NextResponse.json({
      message: assistantMessage(content, {
        blocks,
        chart: charts[0],
        pending: validWrites,
        confirmationId,
        confirmationToken,
      }),
    });
  }

  const content = [
    plan.reply.trim(),
    ...summaries,
    invalid.length ? `I need a little more information:\n${invalid.map((i) => `- ${i}`).join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  return NextResponse.json({
    message: assistantMessage(content || "I couldn't find anything for that.", {
      blocks,
      chart: charts[0],
    }),
  });
}

async function executeActions(
  ctx: { orgId: string; userId: string; role: string },
  confirmationId: string,
  actions: ChatPendingAction[],
  baseUrl: string
) {
  // One confirmation = one execution. A replayed confirmation (double-click,
  // network retry) returns the stored result instead of running again.
  const requestHash = createHash("sha256").update(JSON.stringify(actions)).digest("hex");
  const replay = await checkAndReserveIdempotencyKey(
    ctx.orgId,
    "chat:execute",
    confirmationId,
    requestHash
  );
  if (replay) return NextResponse.json(replay.responseBody);

  const blocks: ChatBlock[] = [];
  const charts: ChartSpec[] = [];
  const done: { summary: string; link?: string }[] = [];
  const failed: string[] = [];

  for (let index = 0; index < actions.length; index += 1) {
    const action = actions[index];
    const tool = findTool(action.tool);
    if (!tool || tool.kind !== "write") {
      failed.push(`${action.summary ?? action.tool}: not a confirmable action.`);
      continue;
    }

    try {
      const result = await callTool(ctx, action.tool, action.args, {
        baseUrl,
        idempotencyKey: `${confirmationId}:${index}`,
      });
      if (result.data) blocks.push(result.data);
      if (result.chart) charts.push(result.chart);
      done.push({ summary: result.summary, link: result.link });
    } catch (err) {
      const message = err instanceof Error ? err.message : "The action failed.";
      failed.push(`${action.summary ?? action.tool}: ${message}`);
      blocks.push({
        kind: "error",
        title: "Action failed",
        message: `${action.summary ?? action.tool} - ${message}`,
      });
    }
  }

  const content = [
    done.length > 0
      ? `Done - here's what I carried out:\n${done
          .map((item, i) => `${i + 1}. ${item.summary}${item.link ? ` — [Open](${item.link})` : ""}`)
          .join("\n")}`
      : "",
    failed.length > 0 ? `Some actions couldn't be completed:\n${failed.map((line) => `- ${line}`).join("\n")}` : "",
    done.length === 0 && failed.length === 0 ? "Nothing was carried out." : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const body = {
    message: assistantMessage(content, {
      blocks,
      chart: charts[0],
    }),
  };
  await completeIdempotencyKey(ctx.orgId, "chat:execute", confirmationId, body, 200);
  return NextResponse.json(body);
}
