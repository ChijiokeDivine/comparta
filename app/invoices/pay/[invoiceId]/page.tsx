// app/invoices/pay/[invoiceId]/page.tsx
"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import {
  STATUS_LABEL,
  STATUS_CLASSES,
  formatUSDC,
  formatDate,
  type InvoiceStatus,
} from "@/app/invoices/_components/format";
import { formatNaira, PAJ_NGN_BANK_NAME } from "@/lib/config/pajChains";
import Image from "next/image";

interface LineItem {
  description: string;
  quantity: string;
  unitPrice: string;
}

interface PublicInvoice {
  id: string;
  orgLegalName: string;
  recipientIdentifier: string;
  lineItems: LineItem[];
  subtotal: string;
  taxAmount: string;
  total: string;
  currency: string;
  status: InvoiceStatus;
  dueDate: string;
  paidAt: string | null;
  paymentLinkSlug: string | null;
  payToAddress: string | null;
}

interface TransferSession {
  paymentLinkPaymentId: string;
  accountNumber: string;
  accountName: string | null;
  bankName: string | null;
  amountNgn: string;
  expiresAt: string | null;
}

const POLL_INTERVAL_MS = 8000;
const PAYABLE_STATUSES: InvoiceStatus[] = ["SENT", "VIEWED", "OVERDUE"];

export default function PayInvoicePage() {
  const params = useParams<{ invoiceId: string }>();
  const [invoice, setInvoice] = useState<PublicInvoice | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [copied, setCopied] = useState(false);

  const [startingTransfer, setStartingTransfer] = useState(false);
  const [transferError, setTransferError] = useState<string | null>(null);
  const [transferSession, setTransferSession] = useState<TransferSession | null>(null);
  const [transferSessionId, setTransferSessionId] = useState<string | null>(null);
  const [copiedAccount, setCopiedAccount] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/invoices/public/${params.invoiceId}`)
      .then(async (res) => {
        if (cancelled) return;
        if (!res.ok) {
          setNotFound(true);
          return;
        }
        const data = await res.json();
        if (!cancelled) setInvoice(data.invoice);
      })
      .catch(() => {
        // ignore transient error on mount
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [params.invoiceId]);

  // Payment confirmation isn't something this page drives — it's written
  // asynchronously by the existing background reconciliation in
  // lib/invoices/reconciliation.ts once it sees a matching inbound
  // transfer. Polling is just how this page notices that happened
  // without asking the payer to hit refresh themselves.
  useEffect(() => {
    if (!invoice || !PAYABLE_STATUSES.includes(invoice.status)) return;
    const id = setInterval(() => {
      fetch(`/api/invoices/public/${params.invoiceId}`)
        .then(async (res) => {
          if (!res.ok) return;
          const data = await res.json();
          setInvoice(data.invoice);
        })
        .catch(() => {
          // transient network hiccup during a background poll — leave the
          // last good state on screen rather than flashing an error
        });
    }, POLL_INTERVAL_MS);
    return () => clearInterval(id);
  }, [invoice, params.invoiceId]);

  // Bank transfer: poll the checkout session; Paj's webhook confirms it and
  // the invoice flip to PAID is picked up on the next invoice fetch.
  const transferSlug = invoice?.paymentLinkSlug ?? null;
  useEffect(() => {
    if (!transferSessionId || !transferSlug) return;
    let stopped = false;
    const id = setInterval(async () => {
      try {
        const res = await fetch(`/api/pay/${transferSlug}/session/${transferSessionId}`, {
          cache: "no-store",
        });
        if (!res.ok || stopped) return;
        const data = await res.json();
        if (data.session.status === "CONFIRMED") {
          stopped = true;
          clearInterval(id);
          const invoiceRes = await fetch(`/api/invoices/public/${params.invoiceId}`, {
            cache: "no-store",
          });
          if (invoiceRes.ok) {
            const invoiceData = await invoiceRes.json();
            if (invoiceData.invoice) setInvoice(invoiceData.invoice);
          }
        } else if (data.session.status === "FAILED") {
          stopped = true;
          clearInterval(id);
          setTransferError(data.session.failureReason ?? "This transfer failed. Please try again.");
          setTransferSession(null);
          setTransferSessionId(null);
        }
      } catch {
        // transient — next tick retries
      }
    }, 4000);
    return () => {
      stopped = true;
      clearInterval(id);
    };
  }, [transferSessionId, transferSlug, params.invoiceId]);

  async function handleStartTransfer() {
    if (!transferSlug) return;
    setStartingTransfer(true);
    setTransferError(null);
    try {
      const res = await fetch(`/api/pay/${transferSlug}/transfer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) {
        setTransferError(data.error ?? "Could not start bank transfer");
        return;
      }
      setTransferSession(data.session);
      setTransferSessionId(data.session.paymentLinkPaymentId);
    } catch {
      setTransferError("Could not start bank transfer");
    } finally {
      setStartingTransfer(false);
    }
  }

  async function handleCopy() {
    if (!invoice?.payToAddress) return;
    try {
      await navigator.clipboard.writeText(invoice.payToAddress);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard unavailable — non-critical, no-op
    }
  }

  async function handleCopyAccount() {
    if (!transferSession) return;
    try {
      await navigator.clipboard.writeText(transferSession.accountNumber);
      setCopiedAccount(true);
      setTimeout(() => setCopiedAccount(false), 1500);
    } catch {
      // clipboard unavailable — non-critical, no-op
    }
  }

  return (
    <div className="min-h-screen bg-[#F7F8FB] flex items-start sm:items-center justify-center px-4 py-10">
      <div className="w-full max-w-lg">
        <div className="flex justify-center mb-6">
          <Image src="/img5.png" alt="Comparta" height={28} width={100} />
        </div>

        {loading ? (
          <div
            className="rounded-2xl border border-[#E5E9F2] bg-white p-6 sm:p-8 space-y-6"
            role="status"
            aria-busy="true"
            aria-label="Loading invoice"
          >
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-2">
                <div className="h-3 w-20 animate-pulse rounded bg-[#E5E9F2]" />
                <div className="h-5 w-40 animate-pulse rounded bg-[#E5E9F2]" />
              </div>
              <div className="h-6 w-16 animate-pulse rounded-full bg-[#E5E9F2]" />
            </div>

            <div className="space-y-2">
              <div className="h-8 w-28 animate-pulse rounded-lg bg-[#E5E9F2]" />
              <div className="h-3 w-24 animate-pulse rounded bg-[#E5E9F2]" />
            </div>

            <div className="rounded-xl border border-[#E5E9F2] divide-y divide-[#F2F4F8]">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex items-center justify-between px-4 py-2.5">
                  <div className="space-y-1.5">
                    <div className="h-4 w-32 animate-pulse rounded bg-[#E5E9F2]" />
                    <div className="h-3 w-20 animate-pulse rounded bg-[#E5E9F2]" />
                  </div>
                  <div className="h-4 w-16 animate-pulse rounded bg-[#E5E9F2]" />
                </div>
              ))}
            </div>

            <div className="rounded-xl bg-[#F7F8FB] p-4 space-y-2">
              <div className="flex justify-between">
                <div className="h-3 w-16 animate-pulse rounded bg-[#E5E9F2]" />
                <div className="h-3 w-12 animate-pulse rounded bg-[#E5E9F2]" />
              </div>
              <div className="flex justify-between">
                <div className="h-3 w-10 animate-pulse rounded bg-[#E5E9F2]" />
                <div className="h-3 w-12 animate-pulse rounded bg-[#E5E9F2]" />
              </div>
              <div className="flex justify-between pt-1 border-t border-[#E5E9F2]">
                <div className="h-4 w-12 animate-pulse rounded bg-[#E5E9F2]" />
                <div className="h-4 w-16 animate-pulse rounded bg-[#E5E9F2]" />
              </div>
            </div>
          </div>
        ) : notFound || !invoice ? (
          <div className="rounded-2xl border border-[#E5E9F2] bg-white p-8 text-center">
            <p className="text-sm text-[#7C8CA6]">This invoice doesn&apos;t exist or hasn&apos;t been sent yet.</p>
          </div>
        ) : (
          <div className="rounded-2xl border border-[#E5E9F2] bg-white p-6 sm:p-8 space-y-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-[#7C8CA6] mb-1">Invoice from</p>
                <p className="text-lg font-semibold text-[#0B1E3F]">{invoice.orgLegalName}</p>
              </div>
              <span
                className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold shrink-0 ${STATUS_CLASSES[invoice.status]}`}
              >
                {STATUS_LABEL[invoice.status]}
              </span>
            </div>

            <div>
              <p className="text-3xl font-semibold text-[#0B1E3F] tabular-nums">
                {formatUSDC(invoice.total)}
              </p>
              <p className="text-sm text-[#7C8CA6] mt-1">
                {invoice.status === "PAID" && invoice.paidAt
                  ? `Paid ${formatDate(invoice.paidAt)}`
                  : `Due ${formatDate(invoice.dueDate)}`}
              </p>
            </div>

            <div className="rounded-xl border border-[#E5E9F2] divide-y divide-[#F2F4F8]">
              {invoice.lineItems.map((li, i) => (
                <div key={i} className="flex items-center justify-between px-4 py-2.5 text-sm">
                  <div>
                    <p className="text-[#0B1E3F]">{li.description}</p>
                    <p className="text-xs text-[#7C8CA6]">
                      {li.quantity} × {formatUSDC(li.unitPrice)}
                    </p>
                  </div>
                  <p className="text-[#0B1E3F] font-medium tabular-nums">
                    {formatUSDC((Number(li.quantity) * Number(li.unitPrice)).toFixed(2))}
                  </p>
                </div>
              ))}
            </div>

            <div className="rounded-xl bg-[#F7F8FB] p-4 space-y-1 text-sm">
              <div className="flex justify-between text-[#3E4A6B]">
                <span>Subtotal</span>
                <span className="tabular-nums">{formatUSDC(invoice.subtotal)}</span>
              </div>
              <div className="flex justify-between text-[#3E4A6B]">
                <span>Tax</span>
                <span className="tabular-nums">{formatUSDC(invoice.taxAmount)}</span>
              </div>
              <div className="flex justify-between font-semibold text-[#0B1E3F] pt-1 border-t border-[#E5E9F2]">
                <span>Total</span>
                <span className="tabular-nums">{formatUSDC(invoice.total)}</span>
              </div>
            </div>

            {invoice.status === "PAID" && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800 text-center">
                This invoice has been paid. Thank you!
              </div>
            )}

            {invoice.status === "VOID" && (
              <div className="rounded-xl border border-[#E5E9F2] bg-[#F7F8FB] p-4 text-sm text-[#7C8CA6] text-center">
                This invoice has been voided and is no longer payable.
              </div>
            )}

            {PAYABLE_STATUSES.includes(invoice.status) && (
              <div className="pt-2 border-t border-[#F2F4F8] space-y-3">
                <p className="text-sm font-semibold text-[#0B1E3F]">Pay by bank transfer</p>

                {transferError && (
                  <div className="rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700">
                    {transferError}
                  </div>
                )}

                {transferSession ? (
                  <>
                    <div className="rounded-xl border border-[#E5E9F2] bg-[#F7F8FB] p-4 space-y-2.5">
                      <div className="flex justify-between text-sm gap-4">
                        <span className="text-[#7C8CA6]">Bank</span>
                        <span className="font-semibold text-[#0B1E3F] text-right">
                          {transferSession.bankName || PAJ_NGN_BANK_NAME}
                        </span>
                      </div>
                      {transferSession.accountName && (
                        <div className="flex justify-between text-sm gap-4">
                          <span className="text-[#7C8CA6]">Account name</span>
                          <span className="font-semibold text-[#0B1E3F] text-right">
                            {transferSession.accountName}
                          </span>
                        </div>
                      )}
                      <div className="flex justify-between text-sm gap-4 items-center">
                        <span className="text-[#7C8CA6]">Account number</span>
                        <span className="flex items-center gap-2">
                          <span className="font-semibold text-[#0B1E3F] font-mono tabular-nums">
                            {transferSession.accountNumber}
                          </span>
                          <button
                            onClick={handleCopyAccount}
                            className="btn-3d btn-3d--sm btn-3d--neutral shrink-0"
                          >
                            {copiedAccount ? "Copied" : "Copy"}
                          </button>
                        </span>
                      </div>
                      <div className="flex justify-between text-sm gap-4">
                        <span className="text-[#7C8CA6]">Amount</span>
                        <span className="font-semibold text-[#0B1E3F] tabular-nums">
                          {formatNaira(transferSession.amountNgn)}
                        </span>
                      </div>
                    </div>
                    <p className="text-xs text-[#7C8CA6]">
                      Send exactly {formatNaira(transferSession.amountNgn)} from your bank app. This page
                      updates automatically once the transfer is received.
                      {transferSession.expiresAt && (
                        <> The account expires {new Date(transferSession.expiresAt).toLocaleTimeString()}.</>
                      )}
                    </p>
                  </>
                ) : invoice.paymentLinkSlug ? (
                  <button
                    onClick={handleStartTransfer}
                    disabled={startingTransfer}
                    className="btn-3d btn-3d--neutral w-full"
                  >
                    {startingTransfer ? "Starting…" : "Pay with transfer"}
                  </button>
                ) : (
                  <p className="text-sm text-[#7C8CA6]">
                    Bank transfer isn&apos;t available for this invoice. Pay with USDC below instead.
                  </p>
                )}
              </div>
            )}

            {PAYABLE_STATUSES.includes(invoice.status) && (
              <div className="pt-2 border-t border-[#F2F4F8] space-y-3">
                <p className="text-sm font-semibold text-[#0B1E3F]">Pay with USDC</p>
                {invoice.payToAddress ? (
                  <>
                    <div className="flex items-center gap-2 rounded-xl border border-[#E5E9F2] bg-[#F7F8FB] px-4 py-3">
                      <span className="text-sm font-mono text-[#0B1E3F] truncate flex-1">
                        {invoice.payToAddress}
                      </span>
                      <button onClick={handleCopy} className="btn-3d btn-3d--sm btn-3d--neutral shrink-0">
                        {copied ? "Copied" : "Copy"}
                      </button>
                    </div>
                    <p className="text-xs text-[#7C8CA6]">
                      Send exactly {formatUSDC(invoice.total)} to the address above. This page
                      updates automatically once payment is received — no need to refresh.
                    </p>
                  </>
                ) : (
                  <p className="text-sm text-[#7C8CA6]">
                    This merchant hasn&apos;t finished setting up payments yet. Check back soon.
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}