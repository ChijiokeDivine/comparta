// app/(app)/invoices/new/page.tsx
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Loader2,
  Plus,
  Trash2,
} from "lucide-react";
import { formatUSDC } from "@/app/invoices/_components/format";
import { useFeedback } from "@/app/(app)/_components/FeedbackProvider";

interface LineItem {
  description: string;
  quantity: string;
  unitPrice: string;
}

const STEPS = [
  { id: 1, label: "Recipient" },
  { id: 2, label: "Items" },
  { id: 3, label: "Review" },
] as const;

const PRIMARY_BTN = {
  "--btn-bg": "#2A5CE6",
  "--btn-bg-hover": "#2450d1",
  "--btn-edge": "#1A3FA8",
  "--btn-edge-hover": "#17358f",
  color: "#ffffff",
} as React.CSSProperties;

const inputClass =
  "w-full rounded-xl border border-[#E5E9F2] bg-white px-4 py-3 text-sm text-[#0B1E3F] placeholder:text-[#B7C2D6] transition-colors focus:border-[#2A5CE6] focus:outline-none";
const labelClass = "mb-2 block text-xs text-[#7C8CA6]";

function emptyLineItem(): LineItem {
  return { description: "", quantity: "1", unitPrice: "" };
}

function todayPlusDays(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
}

function lineTotalPreview(item: LineItem): string {
  const qty = Number(item.quantity) || 0;
  const price = Number(item.unitPrice) || 0;
  return (qty * price).toFixed(2);
}

function StepIndicator({ step }: { step: 1 | 2 | 3 }) {
  return (
    <ol className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs" aria-label="Progress">
      {STEPS.map((s, i) => (
        <li
          key={s.id}
          aria-current={step === s.id ? "step" : undefined}
          className="flex items-center gap-3"
        >
          <span
            className={
              step === s.id
                ? "font-medium text-[#0B1E3F]"
                : "text-[#7C8CA6]"
            }
          >
            {s.id}. {s.label}
          </span>
          {i < STEPS.length - 1 && (
            <span aria-hidden="true" className="h-px w-8 bg-[#E5E9F2]" />
          )}
        </li>
      ))}
    </ol>
  );
}

export default function NewInvoicePage() {
  const router = useRouter();
  const { cue } = useFeedback();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [recipientIdentifier, setRecipientIdentifier] = useState("");
  const [recipientEmail, setRecipientEmail] = useState("");
  const [dueDate, setDueDate] = useState(() => todayPlusDays(14));
  const [taxAmount, setTaxAmount] = useState("");
  const [lineItems, setLineItems] = useState<LineItem[]>([emptyLineItem()]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ id: string; total: string } | null>(null);

  const subtotalPreview = lineItems.reduce((sum, li) => {
    const qty = Number(li.quantity) || 0;
    const price = Number(li.unitPrice) || 0;
    return sum + qty * price;
  }, 0);
  const taxPreview = Number(taxAmount) || 0;
  const totalPreview = subtotalPreview + taxPreview;

  function updateLineItem(index: number, patch: Partial<LineItem>) {
    setLineItems((prev) => prev.map((li, i) => (i === index ? { ...li, ...patch } : li)));
  }

  function addLineItem() {
    cue("tap");
    setLineItems((prev) => [...prev, emptyLineItem()]);
  }

  function removeLineItem(index: number) {
    if (lineItems.length <= 1) return;
    cue("tap");
    setLineItems((prev) => prev.filter((_, i) => i !== index));
  }

  function validateRecipient(): boolean {
    if (!recipientIdentifier.trim()) {
      setError("Add the person or business this invoice is for.");
      cue("error");
      return false;
    }
    const email = recipientEmail.trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setError("That email doesn't look right.");
      cue("error");
      return false;
    }
    return true;
  }

  function validateItems(): boolean {
    for (const li of lineItems) {
      if (!li.description.trim() || !li.quantity.trim() || !li.unitPrice.trim()) {
        setError("Give every line a description, quantity, and price.");
        cue("error");
        return false;
      }
      if (!/^\d+(\.\d{1,4})?$/.test(li.quantity.trim()) || Number(li.quantity) <= 0) {
        setError("Quantities must be numbers greater than zero.");
        cue("error");
        return false;
      }
      if (!/^\d+(\.\d{1,6})?$/.test(li.unitPrice.trim()) || Number(li.unitPrice) <= 0) {
        setError("Unit prices must be numbers greater than zero.");
        cue("error");
        return false;
      }
    }
    return true;
  }

  function validateTerms(): boolean {
    if (!dueDate) {
      setError("Pick a due date.");
      cue("error");
      return false;
    }
    if (dueDate < todayPlusDays(0)) {
      setError("Due date can't be in the past.");
      cue("error");
      return false;
    }
    const tax = taxAmount.trim();
    if (tax && (!/^\d+(\.\d{1,6})?$/.test(tax) || Number(tax) < 0)) {
      setError("Tax must be a valid USDC amount.");
      cue("error");
      return false;
    }
    return true;
  }

  function goNext() {
    setError(null);
    if (step === 1) {
      if (!validateRecipient()) return;
      cue("next");
      setStep(2);
      return;
    }
    if (step === 2) {
      if (!validateItems()) return;
      cue("next");
      setStep(3);
    }
  }

  function goBack() {
    setError(null);
    if (step === 1) return;
    cue("back");
    setStep(step === 3 ? 2 : 1);
  }

  async function createInvoice() {
    setError(null);
    if (!validateRecipient() || !validateItems() || !validateTerms()) return;

    cue("tap");
    setSubmitting(true);
    try {
      const res = await fetch("/api/invoices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recipientIdentifier: recipientIdentifier.trim(),
          recipientEmail: recipientEmail.trim() || undefined,
          dueDate,
          taxAmount: taxAmount.trim() || undefined,
          lineItems: lineItems.map((li) => ({
            description: li.description.trim(),
            quantity: li.quantity.trim(),
            unitPrice: li.unitPrice.trim(),
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not create invoice");
        cue("error");
        return;
      }
      setCreated({ id: data.invoice.id, total: data.invoice.total });
      cue("success");
    } catch {
      setError("Could not create invoice");
      cue("error");
    } finally {
      setSubmitting(false);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (step < 3) {
      goNext();
      return;
    }
    void createInvoice();
  }

  function reset() {
    cue("tap");
    setCreated(null);
    setStep(1);
    setRecipientIdentifier("");
    setRecipientEmail("");
    setDueDate(todayPlusDays(14));
    setTaxAmount("");
    setLineItems([emptyLineItem()]);
    setError(null);
  }

  if (created) {
    return (
      <div className="mx-auto w-full max-w-[760px] pb-16 pt-2 sm:pt-4">
        <div className="rounded-2xl border border-[#E5E9F2] bg-white px-6 py-14 text-center sm:px-10">
          <CheckCircle2
            size={28}
            strokeWidth={1.6}
            aria-hidden="true"
            className="mx-auto text-[#0B1E3F]"
          />
          <h2 className="mt-5 text-xl font-medium tracking-[-0.01em] text-[#0B1E3F]">
            Invoice created
          </h2>
          <p className="mt-2 text-sm text-[#7C8CA6]">
            Ready to send to {recipientIdentifier}.
          </p>

          <div className="mx-auto mt-8 w-full max-w-xs border-t border-[#F2F4F8] pt-6">
            <p className="text-xs text-[#7C8CA6]">Total</p>
            <p className="mt-2 text-2xl font-medium tracking-[-0.02em] text-[#0B1E3F] tabular-nums">
              {formatUSDC(created.total)}
            </p>
          </div>

          <div className="mx-auto mt-8 flex w-full max-w-xs flex-col gap-2">
            <button
              type="button"
              onClick={() => {
                cue("tap");
                router.push(`/invoices/${created.id}`);
                router.refresh();
              }}
              className="btn-3d w-full"
              style={PRIMARY_BTN}
            >
              View invoice
            </button>
            <button
              type="button"
              onClick={reset}
              className="w-full rounded-xl px-4 py-2.5 text-sm font-medium text-[#7C8CA6] transition-colors hover:text-[#0B1E3F]"
            >
              Create another
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[760px] pb-16 pt-2 sm:pt-4">
      <header className="space-y-3">
        <button
          type="button"
          onClick={() => {
            cue("back");
            router.push("/invoices");
          }}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#7C8CA6] transition-colors hover:text-[#0B1E3F]"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          Invoices
        </button>
        <h1 className="text-[20px] font-medium leading-none tracking-[-0.02em] text-[#0B1E3F] sm:text-[22px]">
          New invoice
        </h1>
      </header>

      <div className="mt-8">
        <StepIndicator step={step} />
      </div>

      <form onSubmit={handleSubmit} className="mt-8 space-y-6">
        {error && (
          <div
            className="rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700"
            role="alert"
            aria-live="assertive"
          >
            {error}
          </div>
        )}

        <div className="rounded-2xl border border-[#E5E9F2] bg-white px-6 py-8 sm:px-10 sm:py-10">
          {step === 1 && (
            <div className="space-y-8">
              <div>
                <h2 className="text-base font-medium text-[#0B1E3F]">Recipient</h2>
                <p className="mt-1 text-xs text-[#7C8CA6]">
                  Who this invoice is for.
                </p>
              </div>

              <div className="space-y-5">
                <div>
                  <label htmlFor="recipient" className={labelClass}>
                    Username, email, or address
                  </label>
                  <input
                    id="recipient"
                    autoFocus
                    value={recipientIdentifier}
                    onChange={(e) => {
                      const val = e.target.value;
                      setRecipientIdentifier(val.startsWith("@") ? val.slice(1) : val);
                    }}
                    placeholder="acme or 0x1234…"
                    className={inputClass}
                  />
                </div>

                <div>
                  <label htmlFor="recipientEmail" className={labelClass}>
                    Recipient email (optional)
                  </label>
                  <input
                    id="recipientEmail"
                    type="email"
                    value={recipientEmail}
                    onChange={(e) => setRecipientEmail(e.target.value)}
                    placeholder="billing@acme.com"
                    className={inputClass}
                  />
                </div>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-8">
              <div>
                <h2 className="text-base font-medium text-[#0B1E3F]">Items</h2>
                <p className="mt-1 text-xs text-[#7C8CA6]">
                  Add each billable line.
                </p>
              </div>

              <div>
                {lineItems.map((li, i) => (
                  <div
                    key={i}
                    className={i > 0 ? "mt-8 border-t border-[#F2F4F8] pt-8" : ""}
                  >
                    <div className="mb-4 flex items-center justify-between">
                      <span className="text-xs text-[#7C8CA6]">Item {i + 1}</span>
                      {lineItems.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeLineItem(i)}
                          aria-label={`Remove line ${i + 1}`}
                          className="-mr-1 rounded-lg p-1.5 text-[#7C8CA6] transition-colors hover:text-[#0B1E3F]"
                        >
                          <Trash2 size={15} />
                        </button>
                      )}
                    </div>

                    <div className="space-y-4">
                      <div>
                        <label htmlFor={`description-${i}`} className={labelClass}>
                          Description
                        </label>
                        <input
                          id={`description-${i}`}
                          value={li.description}
                          onChange={(e) => updateLineItem(i, { description: e.target.value })}
                          placeholder="Brand design sprint"
                          className={inputClass}
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-4">
                        <div>
                          <label htmlFor={`quantity-${i}`} className={labelClass}>
                            Quantity
                          </label>
                          <input
                            id={`quantity-${i}`}
                            value={li.quantity}
                            onChange={(e) => updateLineItem(i, { quantity: e.target.value })}
                            inputMode="decimal"
                            className={inputClass}
                          />
                        </div>
                        <div>
                          <label htmlFor={`unitPrice-${i}`} className={labelClass}>
                            Unit price (USDC)
                          </label>
                          <input
                            id={`unitPrice-${i}`}
                            value={li.unitPrice}
                            onChange={(e) => updateLineItem(i, { unitPrice: e.target.value })}
                            inputMode="decimal"
                            placeholder="0.00"
                            className={inputClass}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="mt-4 flex items-center justify-between text-xs">
                      <span className="text-[#7C8CA6]">Line total</span>
                      <span className="font-medium text-[#0B1E3F] tabular-nums">
                        {formatUSDC(lineTotalPreview(li))}
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={addLineItem}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#3E4A6B] transition-colors hover:text-[#0B1E3F]"
              >
                <Plus size={14} aria-hidden="true" />
                Add item
              </button>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-8">
              <div>
                <h2 className="text-base font-medium text-[#0B1E3F]">Review</h2>
                <p className="mt-1 text-xs text-[#7C8CA6]">
                  Set the due date and review the total.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                <div>
                  <label htmlFor="dueDate" className={labelClass}>
                    Due date
                  </label>
                  <input
                    id="dueDate"
                    type="date"
                    value={dueDate}
                    min={todayPlusDays(0)}
                    onChange={(e) => setDueDate(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label htmlFor="tax" className={labelClass}>
                    Tax (optional, USDC)
                  </label>
                  <input
                    id="tax"
                    type="text"
                    inputMode="decimal"
                    value={taxAmount}
                    onChange={(e) => setTaxAmount(e.target.value)}
                    placeholder="0.00"
                    className={inputClass}
                  />
                </div>
              </div>

              <dl className="space-y-3 border-t border-[#F2F4F8] pt-6 text-sm">
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-[#7C8CA6]">Recipient</dt>
                  <dd className="max-w-[60%] truncate font-medium text-[#0B1E3F]">
                    {recipientIdentifier}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-[#7C8CA6]">Line items</dt>
                  <dd className="font-medium text-[#0B1E3F]">{lineItems.length}</dd>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-[#7C8CA6]">Subtotal</dt>
                  <dd className="text-[#0B1E3F] tabular-nums">
                    {formatUSDC(subtotalPreview.toFixed(2))}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-[#7C8CA6]">Tax</dt>
                  <dd className="text-[#0B1E3F] tabular-nums">
                    {formatUSDC(taxPreview.toFixed(2))}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4 border-t border-[#F2F4F8] pt-4 text-base font-medium text-[#0B1E3F]">
                  <dt>Total</dt>
                  <dd className="tabular-nums">{formatUSDC(totalPreview.toFixed(2))}</dd>
                </div>
              </dl>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-3">
          {step > 1 ? (
            <button
              type="button"
              onClick={goBack}
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2.5 text-sm text-[#7C8CA6] transition-colors hover:text-[#0B1E3F] disabled:opacity-50"
            >
              <ArrowLeft size={15} aria-hidden="true" /> Back
            </button>
          ) : (
            <span />
          )}

          {step < 3 ? (
            <button type="submit" className="btn-3d min-w-[140px]" style={PRIMARY_BTN}>
              Continue <ArrowRight size={15} aria-hidden="true" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={submitting}
              className="btn-3d min-w-[160px]"
              style={PRIMARY_BTN}
            >
              {submitting ? (
                <>
                  <Loader2 size={15} className="animate-spin" aria-hidden="true" /> Creating…
                </>
              ) : (
                "Create invoice"
              )}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
