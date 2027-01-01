// app/(app)/payment-links/new/NewPaymentLinkForm.tsx
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Loader2,
} from "lucide-react";
import { formatUSDC } from "@/app/invoices/_components/format";
import { useFeedback } from "@/app/(app)/_components/FeedbackProvider";

interface Bucket {
  id: string;
  name: string;
}

const PRIMARY_BTN = {
  "--btn-bg": "#2A5CE6",
  "--btn-bg-hover": "#2450d1",
  "--btn-edge": "#1A3FA8",
  "--btn-edge-hover": "#17358f",
  color: "#ffffff",
} as React.CSSProperties;

const inputClass =
  "w-full rounded-xl border border-[#E5E9F2] bg-white px-4 py-3 text-sm text-[#0B1E3F] placeholder:text-[#B7C2D6] transition-colors focus:border-[#2A5CE6] focus:outline-none disabled:opacity-50";
const labelClass = "mb-2 block text-xs text-[#7C8CA6]";

const STEPS = [
  { id: 1, label: "Details" },
  { id: 2, label: "Destination" },
] as const;

function todayPlusDays(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
}

function isValidAmount(value: string): boolean {
  return /^\d+(\.\d{1,6})?$/.test(value.trim()) && Number(value) > 0;
}

function StepIndicator({ step }: { step: 1 | 2 }) {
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

export default function NewPaymentLinkForm({
  buckets,
  disabled,
}: {
  buckets: Bucket[];
  disabled: boolean;
}) {
  const router = useRouter();
  const { cue } = useFeedback();

  const [type, setType] = useState<"FIXED_AMOUNT" | "OPEN_AMOUNT">("FIXED_AMOUNT");
  const [step, setStep] = useState<1 | 2>(1);
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [maxUses, setMaxUses] = useState("");
  const [receivingLedgerAccountId, setReceivingLedgerAccountId] = useState(
    buckets[0]?.id ?? ""
  );
  const [showLimits, setShowLimits] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [created, setCreated] = useState<{
    id: string;
    url: string;
    type: "FIXED_AMOUNT" | "OPEN_AMOUNT";
    amount: string | null;
  } | null>(null);

  function toggleLimits() {
    if (disabled) return;
    cue("tap");
    const next = !showLimits;
    setShowLimits(next);
    if (!next) {
      setExpiresAt("");
      setMaxUses("");
    }
  }

  function validateDetails(): boolean {
    if (type === "FIXED_AMOUNT" && !isValidAmount(amount)) {
      setError("Enter an amount greater than zero.");
      cue("error");
      return false;
    }
    return true;
  }

  function validateDestination(): boolean {
    if (!receivingLedgerAccountId) {
      setError("Choose a bucket to receive payments into.");
      cue("error");
      return false;
    }
    if (expiresAt && expiresAt <= todayPlusDays(0)) {
      setError("Expiry date must be in the future.");
      cue("error");
      return false;
    }
    if (maxUses.trim() && (!/^\d+$/.test(maxUses.trim()) || Number(maxUses) <= 0)) {
      setError("Max uses must be a positive whole number.");
      cue("error");
      return false;
    }
    return true;
  }

  function goNext() {
    setError(null);
    if (step === 1) {
      if (!validateDetails()) return;
      cue("next");
      setStep(2);
    }
  }

  function goBack() {
    setError(null);
    if (step === 1) return;
    cue("back");
    setStep(1);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (step < 2) {
      goNext();
      return;
    }

    setError(null);
    if (!validateDetails() || !validateDestination()) return;

    cue("tap");
    setSubmitting(true);
    try {
      const res = await fetch("/api/payment-links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type,
          amount: type === "FIXED_AMOUNT" ? amount.trim() : undefined,
          description: description.trim() || undefined,
          expiresAt: expiresAt ? new Date(expiresAt).toISOString() : undefined,
          maxUses: maxUses.trim() ? Number(maxUses) : undefined,
          receivingLedgerAccountId,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not create payment link");
        cue("error");
        return;
      }
      setCreated({
        id: data.paymentLink.id,
        url: new URL(data.paymentLink.url, window.location.origin).toString(),
        type,
        amount: data.paymentLink.amount ?? null,
      });
      setCopied(false);
      cue("success");
    } catch {
      setError("Could not create payment link");
      cue("error");
    } finally {
      setSubmitting(false);
    }
  }

  function reset() {
    cue("tap");
    setCreated(null);
    setCopied(false);
    setStep(1);
    setType("FIXED_AMOUNT");
    setAmount("");
    setDescription("");
    setExpiresAt("");
    setMaxUses("");
    setShowLimits(false);
    setReceivingLedgerAccountId(buckets[0]?.id ?? "");
    setError(null);
  }

  if (created) {
    return (
      <div className="w-full pb-16 pt-2 sm:pt-4">
        <div className="rounded-2xl border border-[#E5E9F2] bg-white px-6 py-14 text-center sm:px-10">
          <CheckCircle2
            size={28}
            strokeWidth={1.6}
            aria-hidden="true"
            className="mx-auto text-[#0B1E3F]"
          />
          <h2 className="mt-5 text-xl font-medium tracking-[-0.01em] text-[#0B1E3F]">
            Payment link created
          </h2>
          <p className="mt-2 text-sm text-[#7C8CA6]">
            Share it with your customer and get paid.
          </p>

          <div className="mx-auto mt-8 w-full max-w-sm border-t border-[#F2F4F8] pt-6 text-left">
            <p className="text-xs text-[#7C8CA6]">Link</p>
            <div className="mt-2 flex items-center gap-2">
              <p className="min-w-0 flex-1 truncate font-mono text-xs text-[#0B1E3F]">
                {created.url}
              </p>
              <button
                type="button"
                onClick={async () => {
                  cue("tap");
                  try {
                    await navigator.clipboard.writeText(created.url);
                    setCopied(true);
                  } catch {
                    cue("error");
                  }
                }}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#E5E9F2] px-3 py-1.5 text-xs font-medium text-[#3E4A6B] transition-colors hover:border-[#C9D3E6] hover:text-[#0B1E3F]"
              >
                {copied ? (
                  <>
                    <Check size={13} strokeWidth={2.5} aria-hidden="true" /> Copied
                  </>
                ) : (
                  <>
                    <Copy size={13} aria-hidden="true" /> Copy link
                  </>
                )}
              </button>
            </div>
            <div className="mt-4 flex items-center justify-between gap-4 border-t border-[#F2F4F8] pt-4 text-sm">
              <span className="text-[#7C8CA6]">Amount</span>
              <span className="font-medium text-[#0B1E3F]">
                {created.type === "FIXED_AMOUNT"
                  ? formatUSDC(created.amount ?? "0")
                  : "Open amount"}
              </span>
            </div>
          </div>

          <div className="mx-auto mt-8 flex w-full max-w-sm flex-col gap-2">
            <button
              type="button"
              onClick={() => {
                cue("tap");
                router.push(`/payment-links/${created.id}`);
                router.refresh();
              }}
              className="btn-3d w-full"
              style={PRIMARY_BTN}
            >
              View payment link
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
    <div className="w-full pb-16 pt-2 sm:pt-4">
      <header className="space-y-3">
        <button
          type="button"
          onClick={() => {
            cue("back");
            router.push("/payment-links");
          }}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#7C8CA6] transition-colors hover:text-[#0B1E3F]"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          Payment links
        </button>
        <h1 className="text-[20px] font-medium leading-none tracking-[-0.02em] text-[#0B1E3F] sm:text-[22px]">
          New payment link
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
                <h2 className="text-base font-medium text-[#0B1E3F]">Details</h2>
                <p className="mt-1 text-xs text-[#7C8CA6]">
                  Set the amount and what it&apos;s for.
                </p>
              </div>

              <div className="space-y-5">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {(["FIXED_AMOUNT", "OPEN_AMOUNT"] as const).map((t) => {
                    const active = type === t;
                    return (
                      <button
                        key={t}
                        type="button"
                        disabled={disabled}
                        onClick={() => {
                          cue("tap");
                          setType(t);
                        }}
                        className={`rounded-xl border bg-white p-4 text-left transition-colors disabled:opacity-50 ${
                          active
                            ? "border-[#0B1E3F]"
                            : "border-[#E5E9F2] hover:border-[#C9D3E6]"
                        }`}
                      >
                        <span className="flex items-start justify-between gap-3">
                          <span className="block text-sm font-medium text-[#0B1E3F]">
                            {t === "FIXED_AMOUNT" ? "Fixed amount" : "Open amount"}
                          </span>
                          {active && (
                            <Check
                              size={15}
                              strokeWidth={2}
                              aria-hidden="true"
                              className="shrink-0 text-[#0B1E3F]"
                            />
                          )}
                        </span>
                        <span className="mt-1 block text-xs text-[#7C8CA6]">
                          {t === "FIXED_AMOUNT"
                            ? "Charge one set price."
                            : "Let the payer decide."}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {type === "FIXED_AMOUNT" && (
                  <div>
                    <label htmlFor="amount" className={labelClass}>
                      Amount
                    </label>
                    <div className="relative">
                      <input
                        id="amount"
                        type="text"
                        inputMode="decimal"
                        value={amount}
                        onChange={(e) => setAmount(e.target.value)}
                        disabled={disabled}
                        placeholder="0.00"
                        className={`${inputClass} pr-16 text-base font-medium`}
                      />
                      <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-xs text-[#7C8CA6]">
                        USDC
                      </span>
                    </div>
                  </div>
                )}

                <div>
                  <label htmlFor="description" className={labelClass}>
                    Description (optional)
                  </label>
                  <input
                    id="description"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    disabled={disabled}
                    maxLength={500}
                    placeholder="e.g. Design retainer - May"
                    className={inputClass}
                  />
                </div>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-8">
              <div>
                <h2 className="text-base font-medium text-[#0B1E3F]">Destination</h2>
                <p className="mt-1 text-xs text-[#7C8CA6]">
                  Where the money should land.
                </p>
              </div>

              <div className="space-y-5">
                <div>
                  <label htmlFor="bucket" className={labelClass}>
                    Receiving bucket
                  </label>
                  <div className="relative">
                    <select
                      id="bucket"
                      value={receivingLedgerAccountId}
                      onChange={(e) => setReceivingLedgerAccountId(e.target.value)}
                      disabled={disabled}
                      className={`${inputClass} appearance-none pr-10`}
                    >
                      {buckets.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      size={16}
                      aria-hidden="true"
                      className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-[#7C8CA6]"
                    />
                  </div>
                </div>

                <div className="border-t border-[#F2F4F8] pt-5">
                  <button
                    type="button"
                    onClick={toggleLimits}
                    disabled={disabled}
                    className="flex w-full items-center justify-between gap-4 text-left disabled:opacity-50"
                  >
                    <span>
                      <span className="block text-sm font-medium text-[#0B1E3F]">
                        Limits
                      </span>
                      <span className="mt-0.5 block text-xs text-[#7C8CA6]">
                        Optional expiry date or maximum uses.
                      </span>
                    </span>
                    {showLimits ? (
                      <ChevronUp
                        size={16}
                        aria-hidden="true"
                        className="shrink-0 text-[#7C8CA6]"
                      />
                    ) : (
                      <ChevronDown
                        size={16}
                        aria-hidden="true"
                        className="shrink-0 text-[#7C8CA6]"
                      />
                    )}
                  </button>

                  {showLimits && (
                    <div className="mt-5 grid grid-cols-1 gap-5 sm:grid-cols-2">
                      <div>
                        <label htmlFor="expiresAt" className={labelClass}>
                          Expires (optional)
                        </label>
                        <input
                          id="expiresAt"
                          type="date"
                          value={expiresAt}
                          min={todayPlusDays(1)}
                          onChange={(e) => setExpiresAt(e.target.value)}
                          disabled={disabled}
                          className={inputClass}
                        />
                      </div>
                      <div>
                        <label htmlFor="maxUses" className={labelClass}>
                          Max uses (optional)
                        </label>
                        <input
                          id="maxUses"
                          type="number"
                          min={1}
                          step={1}
                          value={maxUses}
                          onChange={(e) => setMaxUses(e.target.value)}
                          disabled={disabled}
                          placeholder="Unlimited"
                          className={inputClass}
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>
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

          {step < 2 ? (
            <button type="submit" className="btn-3d min-w-[140px]" style={PRIMARY_BTN}>
              Continue <ArrowRight size={15} aria-hidden="true" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={disabled || submitting}
              className="btn-3d min-w-[180px]"
              style={PRIMARY_BTN}
            >
              {submitting ? (
                <>
                  <Loader2 size={15} className="animate-spin" aria-hidden="true" /> Creating…
                </>
              ) : (
                "Create payment link"
              )}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
