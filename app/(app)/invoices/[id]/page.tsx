// app/(app)/invoices/[id]/page.tsx
"use client";

import { useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { isValidAddress } from "@/lib/identity/address";
import {
  STATUS_LABEL,
  STATUS_CLASSES,
  EVENT_LABEL,
  formatMoney,
  formatDate,
  type InvoiceStatus,
} from "@/app/invoices/_components/format";
import {
  ArrowLeft,
  Download,
  Mail,
  MoreVertical,
  ReceiptText,
  Send,
  Share2,
  Ban,
} from "lucide-react";

/* ---------- Grain / noise (same recipe as the Contacts avatars) ---------- */
const NOISE_SVG = `<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'>
  <filter id='n'>
    <feTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/>
    <feColorMatrix type='saturate' values='0'/>
  </filter>
  <rect width='100%' height='100%' filter='url(#n)'/>
</svg>`;
const NOISE_URL = `url("data:image/svg+xml,${encodeURIComponent(NOISE_SVG)}")`;

// Light-blue variant of the Contacts blue palette: soft sky base with
// pale highlights and one deeper spot so the circle still has depth.
const CLIENT_AVATAR_BG = [
  "radial-gradient(circle at 74% 78%, #DCEBFF 0%, transparent 62%)",
  "radial-gradient(circle at 14% 12%, #62A0FF 0%, transparent 64%)",
  "radial-gradient(circle at 88% 22%, #B9DCFF 0%, transparent 52%)",
  "#86B9FF",
].join(", ");

interface LineItem {
  description: string;
  quantity: string;
  unitPrice: string;
}

interface InvoiceEvent {
  id: string;
  eventType: keyof typeof EVENT_LABEL | string;
  createdAt: string;
}

interface Invoice {
  id: string;
  recipientIdentifier: string;
  recipientEmail: string | null;
  lineItems: LineItem[];
  subtotal: string;
  taxAmount: string;
  total: string;
  currency: string;
  status: InvoiceStatus;
  dueDate: string;
  createdAt: string;
  events: InvoiceEvent[];
}

const ACTION_BUTTON_STYLE = {
  "--btn-bg": "#2A5CE6",
  "--btn-bg-hover": "#2450d1",
  "--btn-edge": "#1A3FA8",
  "--btn-edge-hover": "#17358f",
  color: "#ffffff",
} as React.CSSProperties;

function invoiceNumber(id: string): string {
  return `INV-${id.slice(-6).toUpperCase()}`;
}

function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden="true" className={`animate-pulse rounded-lg bg-[#E5E9F2] ${className}`} />;
}

export default function InvoiceDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();

  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [voiding, setVoiding] = useState(false);
  const [confirmVoid, setConfirmVoid] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id]);

  // Close the overflow menu on outside press or Escape.
  useEffect(() => {
    if (!menuOpen) return;
    function onPointerDown(event: PointerEvent) {
      if (!menuRef.current?.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setMenuOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  // Escape closes the void confirmation.
  useEffect(() => {
    if (!confirmVoid) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !voiding) setConfirmVoid(false);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [confirmVoid, voiding]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  async function load() {
    setLoading(true);
    try {
      const res = await fetch(`/api/invoices/${params.id}`);
      if (!res.ok) {
        setNotFound(true);
        return;
      }
      const data = await res.json();
      setInvoice(data.invoice);
    } catch {
      setActionError("Failed to load invoice");
    } finally {
      setLoading(false);
    }
  }

  async function handleSend() {
    setActionError(null);
    setSending(true);
    setMenuOpen(false);
    try {
      const res = await fetch(`/api/invoices/${params.id}/send`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setActionError(data.error ?? "Could not send invoice");
        return;
      }
      await load();
    } catch {
      setActionError("Could not send invoice");
    } finally {
      setSending(false);
    }
  }

  async function handleVoid() {
    setActionError(null);
    setVoiding(true);
    try {
      const res = await fetch(`/api/invoices/${params.id}/void`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setActionError(data.error ?? "Could not void invoice");
        return;
      }
      await load();
    } catch {
      setActionError("Could not void invoice");
    } finally {
      setVoiding(false);
      setConfirmVoid(false);
    }
  }

  async function handleShare() {
    if (!invoice) return;
    const url = `${window.location.origin}/invoices/pay/${invoice.id}`;
    const title = `Invoice ${invoiceNumber(invoice.id)}`;
    try {
      if (typeof navigator.share === "function") {
        await navigator.share({ title, url });
        return;
      }
    } catch (err) {
      // User dismissed the native share sheet — nothing else to do.
      if (err instanceof DOMException && err.name === "AbortError") return;
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setActionError("Could not copy the invoice link");
    }
  }

  if (loading) {
    return (
      <div
        className="mx-auto w-full max-w-xl space-y-5"
        role="status"
        aria-busy="true"
        aria-label="Loading invoice"
      >
        <div className="flex items-center justify-between">
          <Skeleton className="h-10 w-10 rounded-full" />
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-10 w-10 rounded-full" />
        </div>

        <div className="rounded-[26px] border border-[#E5E9F2] bg-[#F7F8FB] p-5 sm:p-7">
          <Skeleton className="h-4 w-36" />
          <Skeleton className="mt-3 h-9 w-44" />
          <div className="mt-5 grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Skeleton className="h-3 w-16" />
              <Skeleton className="h-3.5 w-24" />
            </div>
            <div className="space-y-2">
              <Skeleton className="h-3 w-16" />
              <Skeleton className="h-3.5 w-24" />
            </div>
          </div>

          <div className="mt-6 rounded-2xl bg-white p-4 sm:p-5">
            <Skeleton className="h-4 w-20" />
            <div className="mt-3.5 flex items-center gap-3">
              <Skeleton className="h-11 w-11 rounded-full" />
              <div className="space-y-2">
                <Skeleton className="h-3.5 w-32" />
                <Skeleton className="h-3 w-40" />
              </div>
            </div>
          </div>

          <div className="mt-3 rounded-2xl bg-white p-4 sm:p-5">
            <Skeleton className="h-4 w-24" />
            <div className="mt-4 space-y-3">
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-3/4" />
            </div>
          </div>

          <div className="mt-4 flex gap-3">
            <Skeleton className="h-10 flex-1 rounded-xl" />
            <Skeleton className="h-10 flex-1 rounded-xl" />
          </div>
        </div>
      </div>
    );
  }
  if (notFound || !invoice) return <div className="text-sm text-[#7C8CA6]">Invoice not found.</div>;

  const canSend = invoice.status === "DRAFT";
  const canVoid = invoice.status !== "PAID" && invoice.status !== "VOID";
  const canShare = !canSend && invoice.status !== "VOID";
  const hasMenu = canSend || canVoid;

  const identifierIsAddress = isValidAddress(invoice.recipientIdentifier);
  const identifierIsEmail = invoice.recipientIdentifier.includes("@");
  const clientName = identifierIsAddress
    ? `${invoice.recipientIdentifier.slice(0, 6)}…${invoice.recipientIdentifier.slice(-4)}`
    : identifierIsEmail
      ? invoice.recipientIdentifier.split("@")[0]
      : invoice.recipientIdentifier;
  const clientEmail =
    invoice.recipientEmail ?? (identifierIsEmail ? invoice.recipientIdentifier : null);

  const subtotalNum = Number(invoice.subtotal);
  const taxNum = Number(invoice.taxAmount);
  const taxPercent =
    subtotalNum > 0 && taxNum > 0 ? Math.round((taxNum / subtotalNum) * 100) : null;
  const taxLabel = taxPercent ? `Tax (${taxPercent}%)` : "Tax";

  return (
    <div className="mx-auto w-full max-w-xl">
      {/* Top bar: back, title, overflow actions */}
      <div className="flex items-center justify-between gap-3 print:hidden">
        <button
          type="button"
          onClick={() => router.push("/invoices")}
          aria-label="Back to invoices"
          className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#E5E9F2] bg-white text-[#0B1E3F] transition-colors hover:bg-[#F7F8FB] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B1E3F]"
        >
          <ArrowLeft size={18} aria-hidden="true" />
        </button>
        <h1 className="text-[17px] font-semibold tracking-[-0.01em] text-[#0B1E3F]">
          Invoice Detail
        </h1>
        {hasMenu ? (
          <div ref={menuRef} className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((open) => !open)}
              aria-label="Invoice actions"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#E5E9F2] bg-white text-[#0B1E3F] transition-colors hover:bg-[#F7F8FB] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B1E3F]"
            >
              <MoreVertical size={18} aria-hidden="true" />
            </button>
            {menuOpen && (
              <div
                role="menu"
                className="absolute right-0 top-full z-30 mt-2 w-48 rounded-xl border border-[#E5E9F2] bg-white p-1.5 shadow-[0_16px_36px_-14px_rgba(11,30,63,0.28)]"
              >
                {canSend && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={sending}
                    onClick={handleSend}
                    className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-left text-[13px] font-medium text-[#0B1E3F] transition-colors hover:bg-[#F7F8FB] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Send size={14} aria-hidden="true" className="text-[#7C8CA6]" />
                    Send invoice
                  </button>
                )}
                {canVoid && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      setConfirmVoid(true);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-left text-[13px] font-medium text-red-600 transition-colors hover:bg-red-50"
                  >
                    <Ban size={14} aria-hidden="true" />
                    Void invoice
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          <span aria-hidden="true" className="h-10 w-10" />
        )}
      </div>

      {actionError && (
        <div
          className="mt-4 rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700 print:hidden"
          role="alert"
        >
          {actionError}
        </div>
      )}

      {/* Invoice sheet */}
      <article
        id="invoice-print"
        className="mt-5 rounded-[26px] border border-[#E5E9F2] bg-[#F7F8FB] p-5 sm:p-7"
      >
        <div className="flex flex-wrap items-center gap-2">
          <ReceiptText size={15} aria-hidden="true" className="text-[#7C8CA6]" />
          <span className="text-[13px] font-medium tracking-wide text-[#3E4A6B]">
            {invoiceNumber(invoice.id)}
          </span>
          <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${STATUS_CLASSES[invoice.status]}`}
          >
            {STATUS_LABEL[invoice.status]}
          </span>
        </div>

        <p className="mt-2 text-[32px] font-bold leading-tight tracking-[-0.03em] text-[#0B1E3F] tabular-nums sm:text-[36px]">
          {formatMoney(invoice.total)}
          <span className="ml-1.5 align-baseline text-base font-semibold tracking-normal text-[#7C8CA6]">
            {invoice.currency}
          </span>
        </p>

        <div className="mt-5 grid grid-cols-2 gap-4">
          <div>
            <p className="text-xs text-[#7C8CA6]">Issued Date</p>
            <p className="mt-1 text-[13px] font-semibold text-[#0B1E3F]">
              {formatDate(invoice.createdAt)}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#7C8CA6]">Due Date</p>
            <p className="mt-1 text-[13px] font-semibold text-[#0B1E3F]">
              {formatDate(invoice.dueDate)}
            </p>
          </div>
        </div>

        <div className="my-5 border-t border-dashed border-[#D5DCE8]" />

        {/* Billed to */}
        <section className="rounded-2xl bg-white p-4 sm:p-5">
          <h2 className="text-sm font-semibold text-[#0B1E3F]">Billed to</h2>
          <div className="mt-3.5 flex items-center gap-3">
            <div
              aria-hidden="true"
              className="relative h-11 w-11 shrink-0 overflow-hidden rounded-full shadow-inner ring-1 ring-black/5"
              style={{ background: CLIENT_AVATAR_BG }}
            >
              <div
                className="pointer-events-none absolute inset-0 opacity-25"
                style={{
                  backgroundImage: NOISE_URL,
                  backgroundSize: "120px 120px",
                  mixBlendMode: "overlay",
                }}
              />
            </div>
            <div className="min-w-0">
              <p className="truncate text-[13px] font-semibold text-[#0B1E3F]">
                {clientName}
              </p>
              {clientEmail && (
                <p className="mt-0.5 flex items-center gap-1.5 text-xs text-[#7C8CA6]">
                  <Mail size={12} aria-hidden="true" className="shrink-0" />
                  <span className="truncate">{clientEmail}</span>
                </p>
              )}
            </div>
          </div>
        </section>

        {/* Item details */}
        <section className="mt-3 rounded-2xl bg-white p-4 sm:p-5">
          <h2 className="text-sm font-semibold text-[#0B1E3F]">Item Details</h2>

          <div className="mt-4 grid grid-cols-[minmax(0,1fr)_40px_84px] gap-2 border-b border-[#F2F4F8] pb-2 text-[11px] text-[#7C8CA6] sm:grid-cols-[minmax(0,1fr)_56px_110px]">
            <span>Description</span>
            <span className="text-center">QTY</span>
            <span className="text-right">Price</span>
          </div>

          <ul className="divide-y divide-[#F7F8FB]">
            {invoice.lineItems.map((li, i) => (
              <li
                key={i}
                className="grid grid-cols-[minmax(0,1fr)_40px_84px] items-start gap-2 py-3 text-[13px] sm:grid-cols-[minmax(0,1fr)_56px_110px]"
              >
                <span className="min-w-0 break-words text-[#3E4A6B]">{li.description}</span>
                <span className="text-center text-[#3E4A6B] tabular-nums">{li.quantity}</span>
                <span className="text-right font-medium text-[#0B1E3F] tabular-nums">
                  {formatMoney((Number(li.quantity) * Number(li.unitPrice)).toFixed(2))}
                </span>
              </li>
            ))}
          </ul>

          <div className="mt-1 space-y-2.5 pt-1 text-[13px]">
            <div className="flex justify-between gap-4 text-[#3E4A6B]">
              <span>Subtotal</span>
              <span className="tabular-nums">{formatMoney(invoice.subtotal)}</span>
            </div>
            <div className="flex justify-between gap-4 text-[#3E4A6B]">
              <span>{taxLabel}</span>
              <span className="tabular-nums">{formatMoney(invoice.taxAmount)}</span>
            </div>
          </div>

          <div className="mt-4 flex justify-between gap-4 border-t border-[#E5E9F2] pt-3.5 text-sm font-semibold text-[#0B1E3F]">
            <span>Total</span>
            <span className="tabular-nums">{formatMoney(invoice.total)}</span>
          </div>
        </section>

        {/* Actions */}
        <div className="mt-4 flex items-center gap-3 print:hidden">
          <button
            type="button"
            onClick={() => window.print()}
            className="btn-3d btn-3d--sm btn-3d--neutral flex-1 whitespace-nowrap"
          >
            <Download size={15} aria-hidden="true" />
            Download PDF
          </button>
          {canSend ? (
            <button
              type="button"
              onClick={handleSend}
              disabled={sending}
              className="btn-3d btn-3d--sm flex-1 whitespace-nowrap"
              style={ACTION_BUTTON_STYLE}
            >
              <Send size={15} aria-hidden="true" />
              {sending ? "Sending…" : "Send invoice"}
            </button>
          ) : canShare ? (
            <button
              type="button"
              onClick={handleShare}
              className="btn-3d btn-3d--sm flex-1 whitespace-nowrap"
              style={ACTION_BUTTON_STYLE}
            >
              <Share2 size={15} aria-hidden="true" />
              {copied ? "Link copied" : "Share"}
            </button>
          ) : null}
        </div>
      </article>

      {/* Activity */}
      {invoice.events.length > 0 && (
        <section className="mt-6 px-1 print:hidden">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#7C8CA6]">
            Activity
          </h2>
          <ol className="mt-3 space-y-3">
            {invoice.events.map((ev) => (
              <li key={ev.id} className="flex items-center gap-3">
                <span className="h-2 w-2 shrink-0 rounded-full bg-[#2A5CE6]" />
                <span className="text-[13px] text-[#0B1E3F]">
                  {EVENT_LABEL[ev.eventType] ?? ev.eventType}
                </span>
                <span className="text-xs text-[#7C8CA6]">{formatDate(ev.createdAt)}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      {/* Void confirmation */}
      {confirmVoid && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="void-invoice-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4 print:hidden"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !voiding) setConfirmVoid(false);
          }}
        >
          <div className="w-full max-w-sm rounded-2xl border border-[#E5E9F2] bg-white p-6 shadow-[0_24px_64px_-24px_rgba(11,30,63,0.35)]">
            <h2 id="void-invoice-title" className="text-base font-semibold text-[#0B1E3F]">
              Void this invoice?
            </h2>
            <p className="mt-2 text-[13px] leading-relaxed text-[#7C8CA6]">
              Voiding an invoice can&apos;t be undone. The client won&apos;t be able to pay it
              anymore.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmVoid(false)}
                disabled={voiding}
                className="btn-3d btn-3d--sm btn-3d--neutral"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleVoid}
                disabled={voiding}
                className="btn-3d btn-3d--sm"
                style={
                  {
                    "--btn-bg": "#DC2626",
                    "--btn-bg-hover": "#c81e1e",
                    "--btn-edge": "#991b1b",
                    "--btn-edge-hover": "#7f1d1d",
                    color: "#ffffff",
                  } as React.CSSProperties
                }
              >
                {voiding ? "Voiding…" : "Void invoice"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
