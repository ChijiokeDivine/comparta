// app/invoices/pay/[invoiceId]/page.tsx
"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useParams } from "next/navigation";
import {
  Ban,
  CalendarDays,
  Check,
  CheckCircle2,
  Copy,
  Landmark,
  Loader2,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import {
  STATUS_LABEL,
  STATUS_CLASSES,
  formatUSDC,
  formatMoney,
  formatDate,
  type InvoiceStatus,
} from "@/app/invoices/_components/format";
import { formatNaira, PAJ_NGN_BANK_NAME } from "@/lib/config/pajChains";
import { SETTLEMENT_CHAIN_LABEL } from "@/lib/config/clientChains";
import WalletPayPanel from "./_components/WalletPayPanel";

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

type PayMethod = "fiat" | "wallet";

const POLL_INTERVAL_MS = 8000;
const PAYABLE_STATUSES: InvoiceStatus[] = ["SENT", "VIEWED", "OVERDUE"];

const PRIMARY_BTN_STYLE = {
  "--btn-bg": "#2A5CE6",
  "--btn-bg-hover": "#2450d1",
  "--btn-edge": "#1A3FA8",
  "--btn-edge-hover": "#17358f",
  color: "#ffffff",
} as React.CSSProperties;

function invoiceNumber(id: string): string {
  return `INV-${id.slice(-6).toUpperCase()}`;
}

/* ---------- Shell: ambient background, brand header, tiny footer ---------- */
function PayShell({ children }: { children: ReactNode }) {
  return (
    <div className="relative min-h-screen overflow-hidden bg-[#F5F7FB] px-4 py-8 sm:py-12">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -left-24 -top-24 h-72 w-72 animate-[payDrift_16s_ease-in-out_infinite] rounded-full bg-[#DCE9FF] opacity-70 blur-3xl motion-reduce:animate-none" />
        <div className="absolute -right-24 top-1/4 h-80 w-80 animate-[payDrift_20s_ease-in-out_infinite_reverse] rounded-full bg-[#E4E4FF] opacity-60 blur-3xl motion-reduce:animate-none" />
        <div className="absolute -bottom-24 left-1/4 h-72 w-72 animate-[payDrift_18s_ease-in-out_infinite] rounded-full bg-[#D9F3FF] opacity-60 blur-3xl motion-reduce:animate-none" />
      </div>

      <div className="relative mx-auto w-full max-w-[500px] animate-[payRise_.46s_cubic-bezier(.22,1,.36,1)_both] motion-reduce:animate-none">
        <header className="mb-5 flex items-center justify-between px-1">
          <Image src="/img5.png" alt="Comparta" height={28} width={100} priority />
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E5E9F2] bg-white/80 px-3 py-1.5 text-[11px] font-medium text-[#5B6B85] backdrop-blur">
            <ShieldCheck size={12} aria-hidden="true" className="text-[#2A5CE6]" />
            Secure payment
          </span>
        </header>

        {children}

        <p className="mt-4 text-center text-[11px] leading-relaxed text-[#8A98B0]">
          Payments settle in USDC on {SETTLEMENT_CHAIN_LABEL}. This page updates
          automatically.
        </p>
      </div>
    </div>
  );
}

export default function PayInvoicePage() {
  const params = useParams<{ invoiceId: string }>();
  const [invoice, setInvoice] = useState<PublicInvoice | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [method, setMethod] = useState<PayMethod | null>(null);

  const [startingTransfer, setStartingTransfer] = useState(false);
  const [transferError, setTransferError] = useState<string | null>(null);
  const [transferSession, setTransferSession] = useState<TransferSession | null>(null);
  const [transferSessionId, setTransferSessionId] = useState<string | null>(null);
  const [copiedAccount, setCopiedAccount] = useState(false);

  const accountCopyTimer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (accountCopyTimer.current !== null) window.clearTimeout(accountCopyTimer.current);
    };
  }, []);

  const fetchInvoice = useCallback(async (): Promise<PublicInvoice | null> => {
    const res = await fetch(`/api/invoices/public/${params.invoiceId}`, {
      cache: "no-store",
    });
    if (!res.ok) return null;
    const data = await res.json();
    return (data.invoice ?? null) as PublicInvoice | null;
  }, [params.invoiceId]);

  const refreshInvoice = useCallback(async () => {
    try {
      const next = await fetchInvoice();
      if (next) setInvoice(next);
    } catch {
      // transient network hiccup — keep the last good state on screen
    }
  }, [fetchInvoice]);

  useEffect(() => {
    let cancelled = false;
    fetchInvoice()
      .then((next) => {
        if (cancelled) return;
        if (!next) {
          setNotFound(true);
          return;
        }
        setInvoice(next);
        setMethod(
          (current) =>
            current ??
            (next.paymentLinkSlug ? "fiat" : next.payToAddress ? "wallet" : null)
        );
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
  }, [fetchInvoice]);

  // Payment confirmation isn't something this page drives — it's written
  // asynchronously by the existing background reconciliation in
  // lib/invoices/reconciliation.ts once it sees a matching inbound
  // transfer (Arc wallet transfer or bridged from another chain). Polling
  // is just how this page notices that happened without asking the payer
  // to hit refresh themselves.
  useEffect(() => {
    if (!invoice || !PAYABLE_STATUSES.includes(invoice.status)) return;
    const id = setInterval(() => {
      void refreshInvoice();
    }, POLL_INTERVAL_MS);
    return () => clearInterval(id);
  }, [invoice, refreshInvoice]);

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
          await refreshInvoice();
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
  }, [transferSessionId, transferSlug, refreshInvoice]);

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

  async function handleCopyAccount() {
    if (!transferSession) return;
    try {
      await navigator.clipboard.writeText(transferSession.accountNumber);
      setCopiedAccount(true);
      if (accountCopyTimer.current !== null) {
        window.clearTimeout(accountCopyTimer.current);
      }
      accountCopyTimer.current = window.setTimeout(() => setCopiedAccount(false), 1800);
    } catch {
      // clipboard unavailable — non-critical, no-op
    }
  }

  // ── loading ─────────────────────────────────────────────────────────

  if (loading) {
    return (
      <PayShell>
        <div
          className="rounded-[28px] border border-white/80 bg-white p-6 shadow-[0_28px_70px_-36px_rgba(11,30,63,0.35)] sm:p-7"
          role="status"
          aria-busy="true"
          aria-label="Loading invoice"
        >
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-2">
              <div className="h-2.5 w-20 animate-pulse rounded bg-[#E5E9F2]" />
              <div className="h-4 w-40 animate-pulse rounded bg-[#E5E9F2]" />
            </div>
            <div className="h-6 w-16 animate-pulse rounded-full bg-[#E5E9F2]" />
          </div>

          <div className="mt-6 space-y-2.5">
            <div className="h-9 w-44 animate-pulse rounded-lg bg-[#E5E9F2]" />
            <div className="h-3 w-32 animate-pulse rounded bg-[#E5E9F2]" />
          </div>

          <div className="mt-7 space-y-3.5 border-t border-dashed border-[#E5E9F2] pt-5">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="h-3.5 w-36 animate-pulse rounded bg-[#E5E9F2]" />
                  <div className="h-2.5 w-20 animate-pulse rounded bg-[#E5E9F2]" />
                </div>
                <div className="h-3.5 w-14 animate-pulse rounded bg-[#E5E9F2]" />
              </div>
            ))}
          </div>

          <div className="mt-6 h-24 animate-pulse rounded-2xl bg-[#F2F4F8]" />
        </div>
      </PayShell>
    );
  }

  // ── not found ───────────────────────────────────────────────────────

  if (notFound || !invoice) {
    return (
      <PayShell>
        <div className="rounded-[28px] border border-white/80 bg-white px-6 py-12 text-center shadow-[0_28px_70px_-36px_rgba(11,30,63,0.35)]">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#F2F4F8] text-[#7C8CA6]">
            <ShieldCheck size={22} aria-hidden="true" />
          </span>
          <p className="mt-4 text-sm font-semibold text-[#0B1E3F]">Invoice unavailable</p>
          <p className="mt-1.5 text-xs leading-relaxed text-[#7C8CA6]">
            This invoice doesn&apos;t exist or hasn&apos;t been sent yet.
          </p>
        </div>
      </PayShell>
    );
  }

  // ── loaded ──────────────────────────────────────────────────────────

  const isPayable = PAYABLE_STATUSES.includes(invoice.status);
  const fiatAvailable = Boolean(invoice.paymentLinkSlug);
  const walletAvailable = Boolean(invoice.payToAddress);
  const activeMethod: PayMethod | null =
    method === "fiat" && fiatAvailable
      ? "fiat"
      : method === "wallet" && walletAvailable
        ? "wallet"
        : fiatAvailable
          ? "fiat"
          : walletAvailable
            ? "wallet"
            : null;

  const tileBase =
    "group flex h-full w-full flex-col items-start gap-2 rounded-2xl border p-3 text-left transition-all duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2A5CE6] disabled:cursor-not-allowed disabled:opacity-45 sm:flex-row sm:items-center sm:gap-3 sm:p-3.5";
  const tileSelected =
    "border-[#2A5CE6] bg-[#F3F7FF] shadow-[0_10px_26px_-18px_rgba(42,92,230,0.65)]";
  const tileIdle =
    "border-[#E5E9F2] bg-white hover:-translate-y-0.5 hover:border-[#C9D4E8] hover:shadow-[0_12px_26px_-20px_rgba(11,30,63,0.4)]";

  return (
    <PayShell>
      <div className="overflow-hidden rounded-[28px] border border-white/80 bg-white shadow-[0_28px_70px_-36px_rgba(11,30,63,0.35)]">
        {/* Invoice header */}
        <div className="relative px-5 pb-5 pt-6 sm:px-7">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-[#EEF4FF] to-transparent"
          />
          <div className="relative flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#8A98B0]">
                Invoice from
              </p>
              <p className="mt-1 truncate text-base font-semibold text-[#0B1E3F]">
                {invoice.orgLegalName}
              </p>
            </div>
            <span
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${STATUS_CLASSES[invoice.status]}`}
            >
              {invoice.status === "PAID" && (
                <CheckCircle2 size={12} aria-hidden="true" />
              )}
              {STATUS_LABEL[invoice.status]}
            </span>
          </div>

          <div className="relative mt-5">
            <p className="text-[36px] font-bold leading-none tracking-[-0.035em] text-[#0B1E3F] tabular-nums sm:text-[42px]">
              {formatMoney(invoice.total)}
              <span className="ml-2 align-baseline text-sm font-semibold tracking-normal text-[#7C8CA6]">
                {invoice.currency}
              </span>
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[#7C8CA6]">
              <span className="inline-flex items-center gap-1.5">
                <CalendarDays size={13} aria-hidden="true" />
                {invoice.status === "PAID" && invoice.paidAt
                  ? `Paid ${formatDate(invoice.paidAt)}`
                  : `Due ${formatDate(invoice.dueDate)}`}
              </span>
              <span className="font-mono text-[11px] tracking-wide text-[#9AA8BE]">
                {invoiceNumber(invoice.id)}
              </span>
            </div>
          </div>
        </div>

        {/* Line items + totals */}
        <div className="border-t border-dashed border-[#E5E9F2] px-5 py-5 sm:px-7">
          <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#8A98B0]">
            Invoice summary
          </p>
          <ul className="mt-3.5 space-y-3">
            {invoice.lineItems.map((li, i) => {
              const lineTotal = (Number(li.quantity) * Number(li.unitPrice)).toFixed(2);
              return (
                <li key={i} className="flex items-start justify-between gap-4 text-sm">
                  <div className="min-w-0">
                    <p className="break-words text-[#0B1E3F]">{li.description}</p>
                    <p className="mt-0.5 text-xs text-[#7C8CA6]">
                      {li.quantity} × {formatMoney(li.unitPrice)}
                    </p>
                  </div>
                  <p className="shrink-0 font-medium text-[#0B1E3F] tabular-nums">
                    {formatMoney(lineTotal)}
                  </p>
                </li>
              );
            })}
          </ul>

          <div className="mt-4 space-y-2 border-t border-dashed border-[#E5E9F2] pt-4 text-[13px]">
            <div className="flex justify-between text-[#5B6B85]">
              <span>Subtotal</span>
              <span className="tabular-nums">{formatMoney(invoice.subtotal)}</span>
            </div>
            <div className="flex justify-between text-[#5B6B85]">
              <span>Tax</span>
              <span className="tabular-nums">{formatMoney(invoice.taxAmount)}</span>
            </div>
            <div className="flex justify-between pt-1 text-sm font-semibold text-[#0B1E3F]">
              <span>Total</span>
              <span className="tabular-nums">{formatUSDC(invoice.total)}</span>
            </div>
          </div>
        </div>

        {/* Paid */}
        {invoice.status === "PAID" && (
          <div className="mx-5 mb-5 flex animate-[payPop_.32s_cubic-bezier(.22,1,.36,1)] items-center gap-3 rounded-2xl border border-emerald-200/70 bg-emerald-50 px-4 py-3.5 motion-reduce:animate-none sm:mx-7">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
              <Check size={17} strokeWidth={3} aria-hidden="true" />
            </span>
            <div>
              <p className="text-sm font-semibold text-emerald-900">Payment received</p>
              <p className="mt-0.5 text-xs text-emerald-700">
                This invoice has been paid. Thank you!
              </p>
            </div>
          </div>
        )}

        {/* Void */}
        {invoice.status === "VOID" && (
          <div className="mx-5 mb-5 flex items-center gap-3 rounded-2xl border border-[#E5E9F2] bg-[#F7F8FB] px-4 py-3.5 sm:mx-7">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-[#7C8CA6]">
              <Ban size={16} aria-hidden="true" />
            </span>
            <div>
              <p className="text-sm font-semibold text-[#0B1E3F]">Invoice voided</p>
              <p className="mt-0.5 text-xs text-[#7C8CA6]">
                This invoice is no longer payable.
              </p>
            </div>
          </div>
        )}

        {/* Pay */}
        {isPayable && (
          <div className="border-t border-[#F2F4F8] px-5 py-5 sm:px-7">
            <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#8A98B0]">
              Choose how to pay
            </p>

            <div
              role="tablist"
              aria-label="Payment method"
              className="mt-3 grid grid-cols-2 gap-2.5"
            >
              <button
                type="button"
                role="tab"
                id="pay-tab-fiat"
                aria-selected={activeMethod === "fiat"}
                aria-controls="pay-panel-fiat"
                disabled={!fiatAvailable}
                title={!fiatAvailable ? "Bank transfer isn't available for this invoice" : undefined}
                onClick={() => {
                  setMethod("fiat");
                  setTransferError(null);
                }}
                className={`${tileBase} ${
                  activeMethod === "fiat" ? tileSelected : tileIdle
                }`}
              >
                <span
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors ${
                    activeMethod === "fiat"
                      ? "bg-[#2A5CE6] text-white"
                      : "bg-[#F2F5FA] text-[#3E4A6B] group-hover:bg-[#E9EFFA]"
                  }`}
                >
                  <Landmark size={16} aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block text-[12.5px] font-semibold leading-tight text-[#0B1E3F] sm:text-[13px]">
                    Pay with fiat
                  </span>
                  <span className="mt-0.5 block text-[11px] text-[#7C8CA6]">
                    Bank transfer
                  </span>
                </span>
              </button>

              <button
                type="button"
                role="tab"
                id="pay-tab-wallet"
                aria-selected={activeMethod === "wallet"}
                aria-controls="pay-panel-wallet"
                disabled={!walletAvailable}
                title={!walletAvailable ? "Wallet payments aren't set up yet" : undefined}
                onClick={() => setMethod("wallet")}
                className={`${tileBase} ${
                  activeMethod === "wallet" ? tileSelected : tileIdle
                }`}
              >
                <span
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors ${
                    activeMethod === "wallet"
                      ? "bg-[#2A5CE6] text-white"
                      : "bg-[#F2F5FA] text-[#3E4A6B] group-hover:bg-[#E9EFFA]"
                  }`}
                >
                  <Wallet size={16} aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block text-[12.5px] font-semibold leading-tight text-[#0B1E3F] sm:text-[13px]">
                    Pay from a wallet
                  </span>
                  <span className="mt-0.5 block text-[11px] text-[#7C8CA6]">
                    USDC · Arc + more
                  </span>
                </span>
              </button>
            </div>

            {!activeMethod && (
              <p className="mt-4 rounded-2xl border border-[#E5E9F2] bg-[#FBFCFE] px-4 py-3.5 text-xs leading-relaxed text-[#7C8CA6]">
                This merchant hasn&apos;t finished setting up payments yet. Check back soon.
              </p>
            )}

            {activeMethod === "fiat" && (
              <div
                key="fiat"
                id="pay-panel-fiat"
                role="tabpanel"
                aria-labelledby="pay-tab-fiat"
                className="mt-4 animate-[payPanelIn_.28s_cubic-bezier(.22,1,.36,1)] motion-reduce:animate-none"
              >
                {transferError && (
                  <div
                    role="alert"
                    className="mb-3 rounded-xl border border-red-100 bg-red-50 px-3.5 py-2.5 text-xs leading-relaxed text-red-700"
                  >
                    {transferError}
                  </div>
                )}

                {transferSession ? (
                  <div className="space-y-3">
                    <div className="rounded-2xl border border-[#E5E9F2] bg-[#FBFCFE] p-4">
                      <span className="inline-flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#5B6B85]">
                        <span className="relative flex h-2 w-2">
                          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#2A5CE6] opacity-60 motion-reduce:hidden" />
                          <span className="relative inline-flex h-2 w-2 rounded-full bg-[#2A5CE6]" />
                        </span>
                        Waiting for transfer
                      </span>

                      <dl className="mt-3.5 space-y-2.5 text-[13px]">
                        <div className="flex items-start justify-between gap-4">
                          <dt className="text-[#7C8CA6]">Bank</dt>
                          <dd className="text-right font-semibold text-[#0B1E3F]">
                            {transferSession.bankName || PAJ_NGN_BANK_NAME}
                          </dd>
                        </div>
                        {transferSession.accountName && (
                          <div className="flex items-start justify-between gap-4">
                            <dt className="text-[#7C8CA6]">Account name</dt>
                            <dd className="text-right font-semibold text-[#0B1E3F]">
                              {transferSession.accountName}
                            </dd>
                          </div>
                        )}
                        <div className="flex items-start justify-between gap-4">
                          <dt className="pt-1 text-[#7C8CA6]">Account number</dt>
                          <dd className="flex items-center gap-2">
                            <span className="font-mono font-semibold tabular-nums text-[#0B1E3F]">
                              {transferSession.accountNumber}
                            </span>
                            <button
                              type="button"
                              onClick={handleCopyAccount}
                              aria-label={
                                copiedAccount ? "Account number copied" : "Copy account number"
                              }
                              title={copiedAccount ? "Copied" : "Copy account number"}
                              className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border bg-white transition-colors ${
                                copiedAccount
                                  ? "border-emerald-200 text-emerald-600"
                                  : "border-[#E5E9F2] text-[#3E4A6B] hover:border-[#2A5CE6] hover:text-[#2A5CE6]"
                              }`}
                            >
                              {copiedAccount ? (
                                <Check size={13} strokeWidth={3} aria-hidden="true" />
                              ) : (
                                <Copy size={13} aria-hidden="true" />
                              )}
                            </button>
                          </dd>
                        </div>
                        <div className="flex items-start justify-between gap-4 border-t border-dashed border-[#E5E9F2] pt-2.5">
                          <dt className="text-[#7C8CA6]">Amount</dt>
                          <dd className="font-semibold tabular-nums text-[#0B1E3F]">
                            {formatNaira(transferSession.amountNgn)}
                          </dd>
                        </div>
                      </dl>
                    </div>

                    <p className="text-[11px] leading-relaxed text-[#7C8CA6]">
                      Send exactly {formatNaira(transferSession.amountNgn)} from your bank
                      app. This page updates automatically once the transfer is received.
                      {transferSession.expiresAt && (
                        <>
                          {" "}
                          The account expires{" "}
                          {new Date(transferSession.expiresAt).toLocaleTimeString()}.
                        </>
                      )}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <button
                      type="button"
                      onClick={handleStartTransfer}
                      disabled={startingTransfer}
                      className="btn-3d w-full"
                      style={PRIMARY_BTN_STYLE}
                    >
                      {startingTransfer ? (
                        <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                      ) : (
                        <Landmark size={16} aria-hidden="true" />
                      )}
                      {startingTransfer ? "Starting…" : "Pay with fiat"}
                    </button>
                    <p className="text-center text-[11px] leading-relaxed text-[#7C8CA6]">
                      Get a Nigerian bank account for this invoice. Pay in naira and the
                      invoice settles automatically.
                    </p>
                  </div>
                )}
              </div>
            )}

            {activeMethod === "wallet" && (
              <div
                key="wallet"
                id="pay-panel-wallet"
                role="tabpanel"
                aria-labelledby="pay-tab-wallet"
                className="mt-4 animate-[payPanelIn_.28s_cubic-bezier(.22,1,.36,1)] motion-reduce:animate-none"
              >
                <WalletPayPanel
                  address={invoice.payToAddress}
                  amount={invoice.total}
                  amountLabel={formatUSDC(invoice.total)}
                  onSent={() => {
                    void refreshInvoice();
                  }}
                />
              </div>
            )}
          </div>
        )}
      </div>
    </PayShell>
  );
}
