// lib/agentWalletAuth.ts
//
// Revocable bearer credentials for agent runtimes. The agent never holds a
// private key — it authenticates to Comparta, and the backend signs the
// vault's `pay` call with the Circle-managed agent wallet.
//
// Tokens are random and only their SHA-256 hash is stored. SHA-256 is safe
// here (unlike passwords) because the token has 192 bits of entropy and
// isn't guessable.

import { createHash, randomBytes } from "node:crypto";

import { prisma } from "@/lib/db/prisma";

const TOKEN_PREFIX = "caw_";
const PREFIX_DISPLAY_LENGTH = 12;

export class AgentAuthError extends Error {
  constructor(message: string, public readonly kind: "NO_AGENT_WALLET" | "INVALID_TOKEN") {
    super(message);
    this.name = "AgentAuthError";
  }
}

export function hashAgentToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export async function issueAgentToken(
  orgId: string
): Promise<{ token: string; prefix: string }> {
  const row = await prisma.agentWallet.findUnique({
    where: { orgId },
    select: { id: true },
  });
  if (!row) {
    throw new AgentAuthError("This organization has no agent wallet yet.", "NO_AGENT_WALLET");
  }

  const token = `${TOKEN_PREFIX}${randomBytes(24).toString("base64url")}`;
  await prisma.agentWallet.update({
    where: { orgId },
    data: {
      agentApiKeyHash: hashAgentToken(token),
      agentApiKeyPrefix: token.slice(0, PREFIX_DISPLAY_LENGTH),
      agentApiKeyCreatedAt: new Date(),
      agentApiKeyLastUsedAt: null,
    },
  });

  return { token, prefix: token.slice(0, PREFIX_DISPLAY_LENGTH) };
}

export async function revokeAgentToken(orgId: string): Promise<void> {
  await prisma.agentWallet.updateMany({
    where: { orgId },
    data: {
      agentApiKeyHash: null,
      agentApiKeyPrefix: null,
      agentApiKeyCreatedAt: null,
      agentApiKeyLastUsedAt: null,
    },
  });
}

export async function authenticateAgentRequest(req: Request): Promise<{ orgId: string }> {
  const header = req.headers.get("authorization") ?? req.headers.get("x-agent-key") ?? "";
  const token = header.toLowerCase().startsWith("bearer ")
    ? header.slice(7).trim()
    : header.trim();

  if (!token.startsWith(TOKEN_PREFIX)) {
    throw new AgentAuthError("Invalid agent token.", "INVALID_TOKEN");
  }

  const row = await prisma.agentWallet.findUnique({
    where: { agentApiKeyHash: hashAgentToken(token) },
    select: { orgId: true },
  });
  if (!row) {
    throw new AgentAuthError("Invalid agent token.", "INVALID_TOKEN");
  }

  // Best-effort usage stamp; never block a payment on it.
  await prisma.agentWallet
    .update({ where: { orgId: row.orgId }, data: { agentApiKeyLastUsedAt: new Date() } })
    .catch(() => {});

  return { orgId: row.orgId };
}
