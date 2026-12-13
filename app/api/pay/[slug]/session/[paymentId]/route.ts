// app/api/pay/[slug]/session/[paymentId]/route.ts
//
// Scoped by slug as well as paymentId even though paymentId (a cuid) is
// already unpractical to guess — cheap defense in depth, and it means a
// stale/mismatched session id from a different link's checkout can never
// leak another merchant's payment status here.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { toDecimalString } from "@/lib/circle/amount";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ slug: string; paymentId: string }> }
) {
  try {
    const { slug, paymentId } = await params;

    const payment = await prisma.paymentLinkPayment.findFirst({
      where: { id: paymentId, paymentLink: { slug } },
      select: {
        id: true,
        method: true,
        status: true,
        amountExpected: true,
        amountPaid: true,
        failureReason: true,
        pajPayment: true,
      },
    });

    if (!payment) {
      return NextResponse.json({ error: "Checkout session not found" }, { status: 404 });
    }

    // Paj exposes no read endpoint for a payment, so a transfer that was
    // never funded stays PENDING locally. Expire it on read once Paj's
    // 30-minute window has passed.
    let status = payment.status;
    let failureReason = payment.failureReason;
    if (payment.method === "TRANSFER" && payment.status === "PENDING") {
      const rawExpiry = (payment.pajPayment as unknown as { expiresAt?: string | number } | null)
        ?.expiresAt;
      const expiryMs =
        typeof rawExpiry === "number"
          ? rawExpiry > 1e12
            ? rawExpiry
            : rawExpiry * 1000
          : rawExpiry
            ? new Date(rawExpiry).getTime()
            : NaN;
      if (Number.isFinite(expiryMs) && expiryMs <= Date.now()) {
        const reason = "The bank transfer window expired before payment was received.";
        const updated = await prisma.paymentLinkPayment.updateMany({
          where: { id: payment.id, status: "PENDING" },
          data: { status: "FAILED", failureReason: reason },
        });
        if (updated.count > 0) {
          status = "FAILED";
          failureReason = reason;
        }
      }
    }

    return NextResponse.json({
      session: {
        id: payment.id,
        method: payment.method,
        status,
        amountExpected: toDecimalString(payment.amountExpected),
        amountPaid: payment.amountPaid !== null ? toDecimalString(payment.amountPaid) : null,
        failureReason,
      },
    });
  } catch (err) {
    console.error("[pay] session status check failed", err);
    return NextResponse.json({ error: "Failed to check checkout status" }, { status: 500 });
  }
}