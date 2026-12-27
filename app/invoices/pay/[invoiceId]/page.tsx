// app/invoices/pay/[invoiceId]/page.tsx
"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useParams } from "next/navigation";
import {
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

const METHOD_TAB_BASE =
  "group flex h-11 items-center gap-1.5 rounded-lg border px-2 text-left transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B1E3F] disabled:cursor-not-allowed disabled:opacity-45 sm:gap-2.5 sm:px-3";
const METHOD_TAB_IDLE =
  "border-[#E5E9F2] bg-white hover:border-[#C9D4E8]";
const METHOD_TAB_ACTIVE =
  "border-[#0B1E3F] bg-[#F7F8FB]";
const METHOD_ICON_BASE =
  "flex h-6 w-6 shrink-0 items-center justify-center rounded-lg transition-colors sm:h-7 sm:w-7";
const METHOD_ICON_IDLE =
  "bg-[#F2F5FA] text-[#3E4A6B] group-hover:bg-[#E9EDF4]";
const METHOD_ICON_ACTIVE = "bg-[#0B1E3F] text-white";

const PRIMARY_BTN =
  "inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#0B1E3F] px-4 text-sm font-semibold text-white transition-colors duration-200 hover:bg-[#172A4D] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B1E3F] disabled:cursor-not-allowed disabled:opacity-60";

function invoiceNumber(id: string): string {
  return `INV-${id.slice(-6).toUpperCase()}`;
}

/* ---------- Shell: brand header, flat card container ---------- */
function PayShell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-[#F7F8FB] px-4 py-8 sm:py-12">
      <div className="mx-auto w-full max-w-[460px] animate-[payRise_.4s_cubic-bezier(.22,1,.36,1)_both] motion-reduce:animate-none">
        <header className="mb-5 flex items-center px-1">
          <Image src="/logo.png" alt="Comparta" height={28} width={100} priority />
        </header>

        {children}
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
          className="rounded-lg border border-[#E5E9F2] bg-white p-5"
          role="status"
          aria-busy="true"
          aria-label="Loading invoice"
        >
          <div className="space-y-2">
            <div className="h-2.5 w-24 animate-pulse rounded bg-[#E5E9F2]" />
            <div className="h-8 w-36 animate-pulse rounded bg-[#E5E9F2]" />
          </div>
          <div className="mt-6 grid grid-cols-2 gap-2.5">
            <div className="h-11 animate-pulse rounded-lg bg-[#E5E9F2]" />
            <div className="h-11 animate-pulse rounded-lg bg-[#E5E9F2]" />
          </div>
        </div>
      </PayShell>
    );
  }

  // ── not found ───────────────────────────────────────────────────────

  if (notFound || !invoice) {
    return (
      <PayShell>
        <div className="rounded-lg border border-[#E5E9F2] bg-white px-6 py-10 text-center">
          <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-lg bg-[#F2F5FA] text-[#7C8CA6]">
            <ShieldCheck size={20} aria-hidden="true" />
          </span>
          <p className="mt-3 text-sm font-semibold text-[#0B1E3F]">Invoice unavailable</p>
          <p className="mt-1 text-xs text-[#7C8CA6]">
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

  const showStatusBadge = invoice.status !== "SENT" && invoice.status !== "VIEWED";
  const dateLine =
    invoice.status === "PAID"
      ? invoice.paidAt
        ? `Paid ${formatDate(invoice.paidAt)}`
        : "Paid"
      : invoice.status === "VOID"
        ? "Void"
        : `Due ${formatDate(invoice.dueDate)}`;
  const showBreakdown =
    Number(invoice.taxAmount) > 0 || Number(invoice.subtotal) !== Number(invoice.total);

  return (
    <PayShell>
      <div className="overflow-hidden rounded-lg border border-[#E5E9F2] bg-white">
        {/* Header */}
        <div className="px-5 pb-4 pt-5">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-[#7C8CA6]">
                {invoice.orgLegalName}
              </p>
              <p className="mt-2 text-[32px] font-bold leading-none tracking-[-0.03em] text-[#0B1E3F] tabular-nums">
                {formatMoney(invoice.total)}
                <span className="ml-1.5 align-baseline text-sm font-semibold tracking-normal text-[#7C8CA6]">
                  {invoice.currency}
                </span>
              </p>
            </div>
            {showStatusBadge && (
              <span
                className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${STATUS_CLASSES[invoice.status]}`}
              >
                {invoice.status === "PAID" && (
                  <CheckCircle2 size={12} aria-hidden="true" />
                )}
                {STATUS_LABEL[invoice.status]}
              </span>
            )}
          </div>

          <div className="mt-3 flex items-center gap-2 text-xs text-[#7C8CA6]">
            <span>{dateLine}</span>
            <span aria-hidden="true" className="text-[#D5DCE8]">
              ·
            </span>
            <span className="font-mono text-[11px] tracking-wide text-[#9AA8BE]">
              {invoiceNumber(invoice.id)}
            </span>
          </div>
        </div>

        {/* Line items */}
        <div className="border-t border-[#EEF2F7] px-5 py-4">
          <ul className="space-y-3">
            {invoice.lineItems.map((li, i) => {
              const lineTotal = (Number(li.quantity) * Number(li.unitPrice)).toFixed(2);
              return (
                <li key={i} className="flex items-start justify-between gap-4 text-[13px]">
                  <div className="min-w-0">
                    <p className="break-words text-[#0B1E3F]">{li.description}</p>
                    <p className="mt-0.5 text-[11px] text-[#7C8CA6]">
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

          {showBreakdown && (
            <div className="mt-4 space-y-2 border-t border-[#EEF2F7] pt-3.5 text-xs text-[#5B6B85]">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span className="tabular-nums">{formatMoney(invoice.subtotal)}</span>
              </div>
              <div className="flex justify-between">
                <span>Tax</span>
                <span className="tabular-nums">{formatMoney(invoice.taxAmount)}</span>
              </div>
            </div>
          )}
        </div>

        {/* Pay */}
        {isPayable && (
          <div className="border-t border-[#EEF2F7] px-5 py-4">
            <div
              role="tablist"
              aria-label="Payment method"
              className="grid grid-cols-2 gap-2.5"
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
                className={`${METHOD_TAB_BASE} ${
                  activeMethod === "fiat" ? METHOD_TAB_ACTIVE : METHOD_TAB_IDLE
                }`}
              >
                <span
                  className={`${METHOD_ICON_BASE} ${
                    activeMethod === "fiat" ? METHOD_ICON_ACTIVE : METHOD_ICON_IDLE
                  }`}
                >
                  <Landmark size={15} aria-hidden="true" />
                </span>
                <span className="min-w-0 text-[11px] font-semibold leading-tight text-[#0B1E3F] sm:text-[13px]">
                  Pay with fiat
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
                className={`${METHOD_TAB_BASE} ${
                  activeMethod === "wallet" ? METHOD_TAB_ACTIVE : METHOD_TAB_IDLE
                }`}
              >
                <span
                  className={`${METHOD_ICON_BASE} ${
                    activeMethod === "wallet" ? METHOD_ICON_ACTIVE : METHOD_ICON_IDLE
                  }`}
                >
                  <Wallet size={15} aria-hidden="true" />
                </span>
                <span className="min-w-0 text-[11px] font-semibold leading-tight text-[#0B1E3F] sm:text-[13px]">
                  Pay from a wallet
                </span>
              </button>
            </div>

            {!activeMethod && (
              <p className="mt-4 rounded-lg border border-[#E5E9F2] bg-[#FBFCFE] px-4 py-3.5 text-xs leading-relaxed text-[#7C8CA6]">
                Payments aren&apos;t set up for this invoice yet. Check back soon.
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
                    className="mb-3 rounded-lg border border-red-100 bg-red-50 px-3.5 py-2.5 text-xs leading-relaxed text-red-700"
                  >
                    {transferError}
                  </div>
                )}

                {transferSession ? (
                  <div className="space-y-3">
                    <div className="rounded-lg border border-[#E5E9F2] bg-[#FBFCFE] p-4">
                      <div className="flex items-center gap-2 text-[11px] font-medium text-[#5B6B85]">
                        <span className="relative flex h-1.5 w-1.5">
                          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#0B1E3F] opacity-40 motion-reduce:hidden" />
                          <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-[#0B1E3F]" />
                        </span>
                        Waiting for transfer
                      </div>

                      <dl className="mt-3 space-y-2.5 text-[13px]">
                        <div className="flex items-start justify-between gap-4">
                          <dt className="text-[#7C8CA6]">Bank</dt>
                          <dd className="text-right font-semibold text-[#0B1E3F]">
                            {transferSession.bankName || PAJ_NGN_BANK_NAME}
                          </dd>
                        </div>
                        {transferSession.accountName && (
                          <div className="flex items-start justify-between gap-4">
                            <dt className="text-[#7C8CA6]">Name</dt>
                            <dd className="text-right font-semibold text-[#0B1E3F]">
                              {transferSession.accountName}
                            </dd>
                          </div>
                        )}
                        <div className="flex items-start justify-between gap-4">
                          <dt className="pt-1 text-[#7C8CA6]">Account</dt>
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
                                  : "border-[#E5E9F2] text-[#3E4A6B] hover:border-[#0B1E3F] hover:text-[#0B1E3F]"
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
                        <div className="flex items-start justify-between gap-4 border-t border-[#EEF2F7] pt-2.5">
                          <dt className="text-[#7C8CA6]">Amount</dt>
                          <dd className="font-semibold tabular-nums text-[#0B1E3F]">
                            {formatNaira(transferSession.amountNgn)}
                          </dd>
                        </div>
                      </dl>
                    </div>

                    <p className="text-[11px] leading-relaxed text-[#7C8CA6]">
                      Send {formatNaira(transferSession.amountNgn)} from your bank app. This page
                      updates automatically.
                      {transferSession.expiresAt && (
                        <> Expires {new Date(transferSession.expiresAt).toLocaleTimeString()}.</>
                      )}
                    </p>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={handleStartTransfer}
                    disabled={startingTransfer}
                    className={PRIMARY_BTN}
                  >
                    {startingTransfer ? (
                      <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                    ) : (
                      <Landmark size={16} aria-hidden="true" />
                    )}
                    {startingTransfer ? "Starting…" : "Get bank account"}
                  </button>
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
