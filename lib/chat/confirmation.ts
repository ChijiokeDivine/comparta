// lib/chat/confirmation.ts
//
// A confirmation is the user's explicit "yes" to a previewed list of write
// actions. The server must be able to trust that the actions it executes are
// exactly the ones it previewed — not a client-edited variant.
//
// planTurn() signs {orgId, confirmationId, actions, exp} with HMAC-SHA256 and
// returns the opaque token with the preview. executeActions() verifies the
// signature, expiry, and org before running anything. Stateless, so it works
// across serverless instances.

import { createHmac, timingSafeEqual } from "node:crypto";
import type { ChatPendingAction } from "./types";

const TTL_MS = 10 * 60 * 1000;

export interface ConfirmationPayload {
  orgId: string;
  confirmationId: string;
  actions: ChatPendingAction[];
  exp: number;
}

export class ConfirmationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfirmationError";
  }
}

function secret(): string {
  const value = process.env.NEXTAUTH_SECRET;
  if (!value) throw new ConfirmationError("Chat confirmations are not configured.");
  return value;
}

function sign(body: string): string {
  return createHmac("sha256", secret()).update(body).digest("base64url");
}

export function createConfirmationToken(payload: Omit<ConfirmationPayload, "exp">): string {
  const full: ConfirmationPayload = { ...payload, exp: Date.now() + TTL_MS };
  const body = Buffer.from(JSON.stringify(full), "utf8").toString("base64url");
  return `${body}.${sign(body)}`;
}

export function verifyConfirmationToken(token: string, orgId: string): ConfirmationPayload {
  const [body, signature] = token.split(".");
  if (!body || !signature) throw new ConfirmationError("That confirmation is invalid.");

  const expected = sign(body);
  const given = Buffer.from(signature);
  const want = Buffer.from(expected);
  if (given.length !== want.length || !timingSafeEqual(given, want)) {
    throw new ConfirmationError("That confirmation is invalid.");
  }

  let payload: ConfirmationPayload;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as ConfirmationPayload;
  } catch {
    throw new ConfirmationError("That confirmation is invalid.");
  }

  if (!payload || payload.orgId !== orgId) {
    throw new ConfirmationError("That confirmation belongs to another workspace.");
  }
  if (!Array.isArray(payload.actions) || payload.actions.length === 0) {
    throw new ConfirmationError("That confirmation has no actions.");
  }
  if (typeof payload.exp !== "number" || payload.exp < Date.now()) {
    throw new ConfirmationError("That confirmation has expired. Please ask again.");
  }
  return payload;
}
