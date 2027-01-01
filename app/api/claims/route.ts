// app/api/claims/route.ts
//
// Org-facing claim list + creation.
//
//   GET  /api/claims            — recent email claims for the signed-in org
//   POST /api/claims            — send USDC to an email address (escrowed in
//                                 CompartaClaim; requires Idempotency-Key)
//
// POST moves real money: the Idempotency-Key is mandatory, and it also feeds
// the deterministic on-chain salt so a retried request can only ever map to
// the same claimId (see lib/claims/create.ts).

import { NextResponse } from "next/server";
import { z } from "zod";

import { prisma } from "@/lib/db/prisma";
import {
  requireApprovedOrg,
  UnauthenticatedError,
  KybNotApprovedError,
} from "@/lib/auth/kyb-gate";
import {
  checkAndReserveIdempotencyKey,
  completeIdempotencyKey,
  failIdempotencyKey,
  hashRequestBody,
  DuplicateRequestError,
} from "@/lib/transfers/idempotency";
import { createEmailClaim } from "@/lib/claims/create";
import { repairSelfClaimReturn } from "@/lib/claims/lifecycle";
import { ClaimError, claimErrorStatus } from "@/lib/claims/errors";
import { serializeClaim } from "@/lib/claims/serialize";
import { getAppUrl } from "@/lib/campaigns/service";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ENDPOINT = "POST /api/claims";

const createSchema = z.object({
  fromLedgerAccountId: z.string().min(1),
  recipientEmail: z.string().min(3).max(254),
  amount: z.string().min(1).max(40),
  memo: z.string().max(500).optional(),
});

export async function GET(req: Request) {
  try {
    const { orgId } = await requireApprovedOrg();
    const url = new URL(req.url);

    const statusParam = url.searchParams.get("status");
    const allowedStatuses = [
      "PENDING",
      "ACTIVE",
      "CLAIMED",
      "RECLAIMING",
      "RECLAIMED",
      "FAILED",
    ] as const;
    const status = allowedStatuses.includes(statusParam as (typeof allowedStatuses)[number])
      ? (statusParam as (typeof allowedStatuses)[number])
      : undefined;

    const limit = Math.min(
      Math.max(Number.parseInt(url.searchParams.get("limit") ?? "50", 10) || 50, 1),
      100
    );

    const claims = await prisma.claim.findMany({
      where: { orgId, ...(status ? { status } : {}) },
      include: { fromLedgerAccount: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
      take: limit,
    });

    // Opportunistic repair: a claim paid out to the org's own wallet should
    // have credited the source bucket back (net zero). If that bookkeeping
    // never landed, fix it now so the list (and next balance read) is right.
    const rows = await Promise.all(
      claims.map(async (c) => {
        if (
          c.status === "CLAIMED" &&
          !c.ledgerCreditedAt &&
          c.claimedByAddress &&
          c.claimedByAddress.toLowerCase() === c.senderAddress.toLowerCase()
        ) {
          try {
            const repaired = await repairSelfClaimReturn(c);
            if (repaired) return { ...c, ...repaired };
          } catch (err) {
            console.error(`[claims] self-claim repair failed for ${c.claimId}`, err);
          }
        }
        return c;
      })
    );

    return NextResponse.json({ claims: rows.map(serializeClaim) });
  } catch (err) {
    if (err instanceof UnauthenticatedError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (err instanceof KybNotApprovedError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    console.error("[claims] list failed", err);
    return NextResponse.json({ error: "Failed to load claims" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  let ctx: { orgId: string; userId: string } | undefined;
  let idempotencyKey: string | undefined;

  try {
    ctx = await requireApprovedOrg();

    idempotencyKey = req.headers.get("idempotency-key")?.trim() || undefined;
    if (!idempotencyKey) {
      return NextResponse.json(
        { error: "Missing required Idempotency-Key header." },
        { status: 400 }
      );
    }
    if (idempotencyKey.length > 200) {
      return NextResponse.json({ error: "Idempotency-Key is too long." }, { status: 400 });
    }

    const body = await req.json().catch(() => null);
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request", issues: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const requestHash = hashRequestBody(parsed.data);
    const replay = await checkAndReserveIdempotencyKey(
      ctx.orgId,
      ENDPOINT,
      idempotencyKey,
      requestHash
    );
    if (replay) {
      return NextResponse.json(replay.responseBody, { status: replay.responseStatus });
    }

    const result = await createEmailClaim({
      orgId: ctx.orgId,
      userId: ctx.userId,
      fromLedgerAccountId: parsed.data.fromLedgerAccountId,
      recipientEmail: parsed.data.recipientEmail,
      amount: parsed.data.amount,
      memo: parsed.data.memo,
      idempotencyKey,
      appUrl: getAppUrl(),
    });

    const responseBody = {
      claim: result.claim,
      emailSent: result.emailSent,
      claimUrl: result.claimUrl,
    };
    await completeIdempotencyKey(ctx.orgId, ENDPOINT, idempotencyKey, responseBody, 201);
    return NextResponse.json(responseBody, { status: 201 });
  } catch (err) {
    if (ctx && idempotencyKey) {
      await failIdempotencyKey(ctx.orgId, ENDPOINT, idempotencyKey);
    }

    if (err instanceof UnauthenticatedError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (err instanceof KybNotApprovedError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    if (err instanceof DuplicateRequestError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    if (err instanceof ClaimError) {
      const status = claimErrorStatus(err.code);
      if (status >= 500) {
        console.error(`[claims] create failed (${err.code})`, err.cause ?? err);
      }
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status }
      );
    }
    console.error("[claims] create failed", err);
    return NextResponse.json({ error: "Failed to create claim" }, { status: 500 });
  }
}
