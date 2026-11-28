// app/api/agent-wallet/token/route.ts
//
// Issues and revokes the bearer token an agent runtime uses to call
// POST /api/agent-wallet/pay. The plaintext token is returned once, on
// issue; only its hash is stored.

import { NextResponse } from "next/server";

import { AgentAuthError, issueAgentToken, revokeAgentToken } from "@/lib/agentWalletAuth";
import { KybNotApprovedError, UnauthenticatedError, requireApprovedOrg } from "@/lib/auth/kyb-gate";

function mapError(err: unknown, action: "issue" | "revoke") {
  if (err instanceof UnauthenticatedError) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (err instanceof KybNotApprovedError) {
    return NextResponse.json({ error: err.message }, { status: 403 });
  }
  if (err instanceof AgentAuthError) {
    return NextResponse.json({ error: err.message }, { status: 409 });
  }
  console.error(`[agent-wallet/token] ${action} failed`, err);
  return NextResponse.json({ error: `Failed to ${action} the agent token.` }, { status: 500 });
}

export async function POST() {
  try {
    const ctx = await requireApprovedOrg();
    const result = await issueAgentToken(ctx.orgId);
    return NextResponse.json(result);
  } catch (err) {
    return mapError(err, "issue");
  }
}

export async function DELETE() {
  try {
    const ctx = await requireApprovedOrg();
    await revokeAgentToken(ctx.orgId);
    return NextResponse.json({ revoked: true });
  } catch (err) {
    return mapError(err, "revoke");
  }
}
