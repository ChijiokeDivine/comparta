// lib/mcp/server.ts
//
// Minimal MCP (Model Context Protocol) server for Comparta's money tools.
//
// It speaks JSON-RPC 2.0 and implements initialize / tools.list / tools.call,
// which is all an MCP client needs for the tool-only profile. The HTTP route
// (app/api/mcp/route.ts) authenticates the request and scopes every call to
// the session's org; the wallet chat calls `callTool` directly in-process.
//
// The server never exposes another org's data: McpContext.orgId is the only
// tenant key the tools use.

import { MCP_TOOLS, runTool, serializeTool, type McpContext, type McpCallOptions } from "./tools";

export const MCP_SERVER_INFO = {
  name: "comparta-money",
  version: "1.0.0",
};

export const MCP_PROTOCOL_VERSION = "2025-06-18";

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

interface JsonRpcSuccess {
  jsonrpc: "2.0";
  id: string | number | null;
  result: unknown;
}

interface JsonRpcError {
  jsonrpc: "2.0";
  id: string | number | null;
  error: { code: number; message: string; data?: unknown };
}

export type JsonRpcResponse = JsonRpcSuccess | JsonRpcError;

export async function callTool(
  ctx: McpContext,
  name: string,
  args: unknown,
  options: McpCallOptions = {}
) {
  return runTool(ctx, name, args, options);
}

export function listTools() {
  return MCP_TOOLS.map(serializeTool);
}

/**
 * Handles one JSON-RPC message. Returns null for notifications (messages with
 * no id), which must not get a response.
 */
export async function handleMcpMessage(
  ctx: McpContext,
  message: unknown,
  options: McpCallOptions = {}
): Promise<JsonRpcResponse | null> {
  if (!isRequest(message)) {
    return errorResponse(null, -32600, "Invalid Request");
  }

  const isNotification = message.id === undefined;
  const id = message.id ?? null;

  try {
    switch (message.method) {
      case "initialize":
        return successResponse(id, {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: false } },
          serverInfo: MCP_SERVER_INFO,
        });

      case "notifications/initialized":
        return null;

      case "ping":
        return successResponse(id, {});

      case "tools/list":
        return successResponse(id, { tools: listTools() });

      case "tools/call": {
        const params = message.params ?? {};
        const name = typeof params.name === "string" ? params.name : "";
        if (!name) return errorResponse(id, -32602, "tools/call requires a tool name");
        const args =
          params.arguments && typeof params.arguments === "object"
            ? (params.arguments as Record<string, unknown>)
            : {};
        const meta = (params._meta ?? {}) as Record<string, unknown>;
        const idempotencyKey =
          typeof meta.idempotencyKey === "string" ? meta.idempotencyKey : options.idempotencyKey;
        const baseUrl = typeof meta.baseUrl === "string" ? meta.baseUrl : options.baseUrl;

        try {
          const result = await callTool(ctx, name, args, { idempotencyKey, baseUrl });
          return successResponse(id, {
            content: [{ type: "text", text: result.summary }],
            structuredContent: result.data ?? result,
            isError: false,
          });
        } catch (err) {
          const messageText = err instanceof Error ? err.message : "Tool failed";
          return successResponse(id, {
            content: [{ type: "text", text: messageText }],
            isError: true,
          });
        }
      }

      default:
        return isNotification ? null : errorResponse(id, -32601, `Method not found: ${message.method}`);
    }
  } catch (err) {
    console.error("[mcp] request failed", err);
    return isNotification
      ? null
      : errorResponse(id, -32603, err instanceof Error ? err.message : "Internal error");
  }
}

function isRequest(value: unknown): value is JsonRpcRequest {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { jsonrpc?: unknown }).jsonrpc === "2.0" &&
    typeof (value as { method?: unknown }).method === "string"
  );
}

function successResponse(id: string | number | null, result: unknown): JsonRpcSuccess {
  return { jsonrpc: "2.0", id, result };
}

function errorResponse(id: string | number | null, code: number, message: string, data?: unknown): JsonRpcError {
  return { jsonrpc: "2.0", id, error: { code, message, ...(data === undefined ? {} : { data }) } };
}
