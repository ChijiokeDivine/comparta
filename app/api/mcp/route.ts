// app/api/mcp/route.ts
//
// Authenticated MCP endpoint (JSON-RPC over HTTP). Every request is scoped to
// the signed-in user's org, so an external MCP client cannot see or move money
// in another tenant. The wallet chat uses lib/mcp/server.ts in-process.

import { NextResponse } from "next/server";
import { requireAuth, UnauthenticatedError } from "@/lib/auth/kyb-gate";
import { handleMcpMessage, MCP_SERVER_INFO } from "@/lib/mcp/server";
import { listTools } from "@/lib/mcp/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function publicBaseUrl(req: Request): string {
  const forwardedHost = req.headers.get("x-forwarded-host");
  const forwardedProto = req.headers.get("x-forwarded-proto");
  if (forwardedHost && forwardedProto) return `${forwardedProto}://${forwardedHost}`;
  return new URL(req.url).origin;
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
  if (body === null) {
    return NextResponse.json(
      { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } },
      { status: 400 }
    );
  }

  const options = { baseUrl: publicBaseUrl(req) };
  const messages = Array.isArray(body) ? body : [body];
  const responses = (
    await Promise.all(messages.map((message) => handleMcpMessage(ctx, message, options)))
  ).filter((response) => response !== null);

  if (responses.length === 0) {
    // Notification-only request.
    return new NextResponse(null, { status: 202 });
  }

  return NextResponse.json(Array.isArray(body) ? responses : responses[0]);
}

export async function GET() {
  return NextResponse.json({
    ...MCP_SERVER_INFO,
    protocol: "mcp",
    transport: "http-jsonrpc",
    tools: listTools().length,
    authenticated: true,
  });
}
