// app/api/pay/[slug]/transfer/route.ts
//
// Starts the Nigerian bank-transfer path for a payment link (or an invoice's
// auto-generated payment link). Returns the Paj virtual account the payer
// must fund; Paj's payment webhook confirms the session once it settles.

import { NextResponse } from "next/server";
import { z } from "zod";
import {
  startTransferCheckout,
  PaymentLinkNotPayableError,
  CheckoutValidationError,
  TransferCheckoutError,
} from "@/lib/paymentLinks/checkout";
import { PajApiError } from "@/lib/paj/client";

const bodySchema = z.object({
  amount: z.string().optional(),
  payerIdentifier: z.string().optional(),
});

export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const { slug } = await params;
    const body = await req.json().catch(() => ({}));
    const parsed = bodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid request", issues: parsed.error.flatten() }, { status: 400 });
    }

    const session = await startTransferCheckout({
      slug,
      amount: parsed.data.amount,
      payerIdentifier: parsed.data.payerIdentifier,
    });
    return NextResponse.json({ session });
  } catch (err) {
    if (err instanceof PaymentLinkNotPayableError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 409 });
    }
    if (err instanceof CheckoutValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    if (err instanceof TransferCheckoutError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    if (err instanceof PajApiError) {
      return NextResponse.json(
        { error: "Bank transfer isn't available right now. Try again shortly." },
        { status: 502 }
      );
    }
    console.error("[pay] transfer checkout failed", err);
    return NextResponse.json({ error: "Failed to start checkout" }, { status: 500 });
  }
}
