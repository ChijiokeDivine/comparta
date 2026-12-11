// app/(app)/allocation-rules/new/NewAllocationRuleForm.tsx
"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Check,
  ChevronDown,
  Clock,
  Loader2,
  Percent,
  Sparkles,
} from "lucide-react";
import { useFeedback } from "@/app/(app)/_components/FeedbackProvider";

interface Bucket {
  id: string;
  name: string;
}

const RULE_TYPES = [
  {
    value: "PERCENTAGE",
    label: "Percentage",
    hint: "A share of each incoming amount.",
  },
  {
    value: "FIXED_AMOUNT",
    label: "Fixed amount",
    hint: "A set USDC amount every time.",
  },
] as const;

const TRIGGERS = [
  {
    value: "ON_INCOMING_PAYMENT",
    label: "On incoming payment",
    hint: "Runs automatically when funds land.",
  },
  {
    value: "SCHEDULED",
    label: "Scheduled",
    hint: "Runs on a recurring cron schedule.",
  },
] as const;

const PRIMARY_BTN = {
  "--btn-bg": "#2A5CE6",
  "--btn-bg-hover": "#2450d1",
  "--btn-edge": "#1A3FA8",
  "--btn-edge-hover": "#17358f",
  color: "#ffffff",
} as React.CSSProperties;

const FIELD_CLASS =
  "w-full rounded-xl border border-[#E5E9F2] bg-white px-4 py-3 text-sm text-[#0B1E3F] transition-shadow focus:border-[#2A5CE6] focus:outline-none focus:ring-4 focus:ring-[#2A5CE6]/10 disabled:opacity-50";

export default function NewAllocationRuleForm({
  buckets,
  disabled,
}: {
  buckets: Bucket[];
  disabled: boolean;
}) {
  const router = useRouter();
  const { cue } = useFeedback();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [direction, setDirection] = useState<"forward" | "back">("forward");

  const [name, setName] = useState("");
  const [ruleType, setRuleType] =
    useState<(typeof RULE_TYPES)[number]["value"]>("PERCENTAGE");
  const [trigger, setTrigger] =
    useState<(typeof TRIGGERS)[number]["value"]>("ON_INCOMING_PAYMENT");
  const [value, setValue] = useState("");
  const [scheduleCron, setScheduleCron] = useState("");
  const [priority, setPriority] = useState("");
  const [sourceLedgerAccountId, setSourceLedgerAccountId] = useState(
    buckets[0]?.id ?? ""
  );
  const [targetLedgerAccountId, setTargetLedgerAccountId] = useState(
    buckets[1]?.id ?? buckets[0]?.id ?? ""
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const targetBuckets = useMemo(
    () => buckets.filter((b) => b.id !== sourceLedgerAccountId),
    [buckets, sourceLedgerAccountId]
  );

  const sourceName =
    buckets.find((b) => b.id === sourceLedgerAccountId)?.name ?? "—";
  const targetName =
    buckets.find((b) => b.id === targetLedgerAccountId)?.name ?? "—";

  function handleSourceChange(next: string) {
    setSourceLedgerAccountId(next);
    if (targetLedgerAccountId === next) {
      const fallback = buckets.find((b) => b.id !== next);
      setTargetLedgerAccountId(fallback?.id ?? "");
    }
  }

  function validateBasics(): boolean {
    if (!sourceLedgerAccountId || !targetLedgerAccountId) {
      setError("Choose both a source and a target bucket.");
      return false;
    }
    if (sourceLedgerAccountId === targetLedgerAccountId) {
      setError("Source and target buckets must be different.");
      return false;
    }
    return true;
  }

  function validateAmount(): boolean {
    const trimmed = value.trim();
    if (!trimmed) {
      setError(
        ruleType === "PERCENTAGE"
          ? "Enter a percentage (e.g. 20 for 20%)."
          : "Enter a USDC amount (e.g. 150.00)."
      );
      return false;
    }
    if (ruleType === "PERCENTAGE") {
      const n = Number(trimmed);
      if (
        !/^\d+(\.\d{1,2})?$/.test(trimmed) ||
        !Number.isFinite(n) ||
        n <= 0 ||
        n > 100
      ) {
        setError("Enter a percentage between 0.01 and 100 (up to 2 decimals).");
        return false;
      }
    } else {
      const n = Number(trimmed);
      if (!/^\d+(\.\d{1,6})?$/.test(trimmed) || !Number.isFinite(n) || n <= 0) {
        setError("Enter a USDC amount greater than zero.");
        return false;
      }
    }
    return true;
  }

  function validateTiming(): boolean {
    if (trigger === "SCHEDULED" && !scheduleCron.trim()) {
      setError("Scheduled rules require a cron expression.");
      return false;
    }
    if (trigger === "ON_INCOMING_PAYMENT" && scheduleCron.trim()) {
      setError('Only "Scheduled" rules can have a cron schedule.');
      return false;
    }
    if (priority.trim()) {
      const p = Number(priority);
      if (!Number.isInteger(p) || p < 0) {
        setError("Priority must be a whole number of 0 or more.");
        return false;
      }
    }
    return true;
  }

  function validateStep(which: 1 | 2 | 3): boolean {
    if (which === 1) return validateBasics();
    if (which === 2) return validateAmount();
    return validateTiming();
  }

  function goNext() {
    setError(null);
    if (!validateStep(step)) {
      cue("error");
      return;
    }
    cue("next");
    setDirection("forward");
    setStep(step === 1 ? 2 : 3);
  }

  function goBack() {
    setError(null);
    if (step === 1) return;
    cue("back");
    setDirection("back");
    setStep(step === 3 ? 2 : 1);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();

    if (step < 3) {
      goNext();
      return;
    }

    setError(null);
    const basicsOk = validateStep(1);
    const amountOk = validateStep(2);
    const timingOk = validateStep(3);
    if (!basicsOk || !amountOk || !timingOk) {
      cue("error");
      return;
    }

    const body: Record<string, unknown> = {
      sourceLedgerAccountId,
      targetLedgerAccountId,
      ruleType,
      value: value.trim(),
      trigger,
      name: name.trim() || undefined,
      scheduleCron:
        trigger === "SCHEDULED" ? scheduleCron.trim() || undefined : undefined,
      priority: priority.trim()
        ? Number.parseInt(priority.trim(), 10)
        : undefined,
    };

    cue("tap");
    setSubmitting(true);
    try {
      const res = await fetch("/api/allocation-rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not create rule");
        cue("error");
        return;
      }
      cue("success");
      router.push("/allocation-rules");
      router.refresh();
    } catch {
      setError("Could not create rule");
      cue("error");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-2xl space-y-6">
      <style>{`
        @keyframes allocationStepForward {
          from { opacity: 0; transform: translateX(24px) }
          to   { opacity: 1; transform: translateX(0) }
        }
        @keyframes allocationStepBack {
          from { opacity: 0; transform: translateX(-24px) }
          to   { opacity: 1; transform: translateX(0) }
        }
        @keyframes allocationReveal {
          from { opacity: 0; transform: translateY(-6px) }
          to   { opacity: 1; transform: translateY(0) }
        }
        @keyframes allocationCheckPop {
          0%   { opacity: 0; transform: scale(.5) }
          60%  { opacity: 1; transform: scale(1.12) }
          100% { opacity: 1; transform: scale(1) }
        }
      `}</style>

      <div>
        <button
          type="button"
          onClick={() => {
            cue("back");
            router.push("/allocation-rules");
          }}
          className="inline-flex items-center gap-1 text-sm font-medium text-[#2A5CE6] hover:underline"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          Allocation rules
        </button>
        <h1 className="mt-3 text-xl font-semibold text-[#0B1E3F]">
          New allocation rule
        </h1>
        <p className="mt-1 text-sm text-[#7C8CA6]">
          Move a slice of every payment into another bucket, automatically.
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        className="overflow-hidden rounded-2xl border border-[#E5E9F2] bg-white"
      >
        {error && (
          <div
            className="mx-5 mt-5 rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700"
            role="alert"
            aria-live="assertive"
          >
            {error}
          </div>
        )}

        <div
          key={step}
          className={`min-h-[380px] p-5 motion-reduce:animate-none sm:p-6 ${
            direction === "forward"
              ? "animate-[allocationStepForward_.4s_cubic-bezier(.22,1,.36,1)]"
              : "animate-[allocationStepBack_.4s_cubic-bezier(.22,1,.36,1)]"
          }`}
        >
          {step === 1 && (
            <div className="space-y-5">
              <div>
                <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-2xl bg-[#EEF3FF] text-[#2A5CE6]">
                  <ArrowLeftRight size={20} />
                </div>
                <h2 className="text-lg font-semibold text-[#0B1E3F]">
                  Set the basics
                </h2>
                <p className="mt-1 text-sm text-[#7C8CA6]">
                  Name your rule and choose the buckets funds move between.
                </p>
              </div>

              <div>
                <label
                  htmlFor="name"
                  className="mb-2 block text-sm font-semibold text-[#0B1E3F]"
                >
                  Name <span className="font-normal text-[#7C8CA6]">(optional)</span>
                </label>
                <input
                  id="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  disabled={disabled || submitting}
                  maxLength={200}
                  placeholder="e.g. Founder savings"
                  className={FIELD_CLASS}
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto_1fr] sm:items-end">
                <div>
                  <label
                    htmlFor="source"
                    className="mb-2 block text-sm font-semibold text-[#0B1E3F]"
                  >
                    From
                  </label>
                  <div className="relative">
                    <select
                      id="source"
                      value={sourceLedgerAccountId}
                      onChange={(e) => handleSourceChange(e.target.value)}
                      disabled={disabled || submitting}
                      className={`${FIELD_CLASS} appearance-none pr-10`}
                    >
                      <option value="" disabled>
                        Select a bucket
                      </option>
                      {buckets.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      size={16}
                      className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-[#7C8CA6]"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-center text-[#7C8CA6] sm:pb-1">
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F2F4F8]">
                    <ArrowRight
                      size={16}
                      className="rotate-90 sm:rotate-0"
                      aria-hidden="true"
                    />
                  </span>
                </div>

                <div>
                  <label
                    htmlFor="target"
                    className="mb-2 block text-sm font-semibold text-[#0B1E3F]"
                  >
                    To
                  </label>
                  <div className="relative">
                    <select
                      id="target"
                      value={targetLedgerAccountId}
                      onChange={(e) => setTargetLedgerAccountId(e.target.value)}
                      disabled={disabled || submitting}
                      className={`${FIELD_CLASS} appearance-none pr-10`}
                    >
                      <option value="" disabled>
                        Select a bucket
                      </option>
                      {targetBuckets.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      size={16}
                      className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-[#7C8CA6]"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-5">
              <div>
                <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-2xl bg-[#EEF3FF] text-[#2A5CE6]">
                  <Percent size={20} />
                </div>
                <h2 className="text-lg font-semibold text-[#0B1E3F]">
                  How much should it allocate?
                </h2>
                <p className="mt-1 text-sm text-[#7C8CA6]">
                  Pick a percentage or a fixed USDC amount.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {RULE_TYPES.map((r) => {
                  const active = ruleType === r.value;
                  return (
                    <button
                      key={r.value}
                      type="button"
                      disabled={disabled || submitting}
                      aria-pressed={active}
                      onClick={() => {
                        cue("tap");
                        setRuleType(r.value);
                        setValue("");
                      }}
                      className={`relative rounded-xl border p-4 text-left transition-all disabled:opacity-50 ${
                        active
                          ? "border-[#2A5CE6] bg-[#EEF3FF]"
                          : "border-[#E5E9F2] bg-white hover:border-[#2A5CE6]"
                      }`}
                    >
                      <span className="block text-sm font-semibold text-[#0B1E3F]">
                        {r.label}
                      </span>
                      <span className="mt-0.5 block text-xs text-[#7C8CA6]">
                        {r.hint}
                      </span>
                      {active && (
                        <span className="absolute right-3 top-3 flex h-5 w-5 animate-[allocationCheckPop_.25s_cubic-bezier(.22,1,.36,1)] items-center justify-center rounded-full bg-[#2A5CE6] text-white motion-reduce:animate-none">
                          <Check size={12} strokeWidth={3} />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              <div>
                <label
                  htmlFor="value"
                  className="mb-2 block text-sm font-semibold text-[#0B1E3F]"
                >
                  {ruleType === "PERCENTAGE" ? "Percentage" : "Amount"}
                  <span className="font-normal text-[#7C8CA6]">
                    {ruleType === "PERCENTAGE" ? " (0.01 – 100)" : " (USDC)"}
                  </span>
                </label>
                <div className="relative">
                  <input
                    id="value"
                    type="text"
                    inputMode="decimal"
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    disabled={disabled || submitting}
                    placeholder={ruleType === "PERCENTAGE" ? "20" : "150.00"}
                    className="w-full rounded-xl border border-[#E5E9F2] bg-white py-3 pl-4 pr-16 text-lg font-semibold text-[#0B1E3F] transition-shadow focus:border-[#2A5CE6] focus:outline-none focus:ring-4 focus:ring-[#2A5CE6]/10 disabled:opacity-50"
                  />
                  <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-xs font-semibold text-[#7C8CA6]">
                    {ruleType === "PERCENTAGE" ? "%" : "USDC"}
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-[#7C8CA6]">
                  {ruleType === "PERCENTAGE"
                    ? "Active percentage rules on the same bucket and trigger can never add up to more than 100%."
                    : "This USDC amount is allocated every time the rule runs."}
                </p>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-5">
              <div>
                <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-2xl bg-[#EEF3FF] text-[#2A5CE6]">
                  <Clock size={20} />
                </div>
                <h2 className="text-lg font-semibold text-[#0B1E3F]">
                  When should it run?
                </h2>
                <p className="mt-1 text-sm text-[#7C8CA6]">
                  Choose what triggers the rule, then fine-tune its order.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {TRIGGERS.map((t) => {
                  const active = trigger === t.value;
                  return (
                    <button
                      key={t.value}
                      type="button"
                      disabled={disabled || submitting}
                      aria-pressed={active}
                      onClick={() => {
                        cue("tap");
                        setTrigger(t.value);
                        if (t.value !== "SCHEDULED") setScheduleCron("");
                      }}
                      className={`relative rounded-xl border p-4 text-left transition-all disabled:opacity-50 ${
                        active
                          ? "border-[#2A5CE6] bg-[#EEF3FF]"
                          : "border-[#E5E9F2] bg-white hover:border-[#2A5CE6]"
                      }`}
                    >
                      <span className="block text-sm font-semibold text-[#0B1E3F]">
                        {t.label}
                      </span>
                      <span className="mt-0.5 block text-xs text-[#7C8CA6]">
                        {t.hint}
                      </span>
                      {active && (
                        <span className="absolute right-3 top-3 flex h-5 w-5 animate-[allocationCheckPop_.25s_cubic-bezier(.22,1,.36,1)] items-center justify-center rounded-full bg-[#2A5CE6] text-white motion-reduce:animate-none">
                          <Check size={12} strokeWidth={3} />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {trigger === "SCHEDULED" && (
                <div className="animate-[allocationReveal_.3s_cubic-bezier(.22,1,.36,1)] motion-reduce:animate-none">
                  <label
                    htmlFor="cron"
                    className="mb-2 block text-sm font-semibold text-[#0B1E3F]"
                  >
                    Schedule (cron expression)
                  </label>
                  <input
                    id="cron"
                    value={scheduleCron}
                    onChange={(e) => setScheduleCron(e.target.value)}
                    disabled={disabled || submitting}
                    placeholder="0 9 * * 1  (every Monday at 9:00)"
                    className={`${FIELD_CLASS} font-mono`}
                  />
                  <p className="mt-1.5 text-xs text-[#7C8CA6]">
                    5-field cron: minute hour day-of-month month day-of-week
                  </p>
                </div>
              )}

              <div>
                <label
                  htmlFor="priority"
                  className="mb-2 block text-sm font-semibold text-[#0B1E3F]"
                >
                  Priority <span className="font-normal text-[#7C8CA6]">(optional)</span>
                </label>
                <input
                  id="priority"
                  type="number"
                  step={1}
                  min={0}
                  value={priority}
                  onChange={(e) => setPriority(e.target.value)}
                  disabled={disabled || submitting}
                  placeholder="0"
                  className={`${FIELD_CLASS} sm:max-w-[10rem]`}
                />
                <p className="mt-1.5 text-xs text-[#7C8CA6]">
                  Lower numbers run first. Rules with the same priority execute in
                  creation order.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-[#EAF0FB] bg-[#F9FBFF] px-4 py-3 text-sm">
                <span className="text-xs font-medium uppercase tracking-wide text-[#7C8CA6]">
                  Summary
                </span>
                <span className="w-full text-[#0B1E3F]">
                  <span className="font-semibold">{sourceName}</span>
                  <ArrowRight
                    size={13}
                    className="mx-1.5 inline text-[#7C8CA6]"
                    aria-hidden="true"
                  />
                  <span className="font-semibold">{targetName}</span>
                  <span className="mx-1.5 text-[#C9D4EA]">·</span>
                  <span className="font-semibold">
                    {value.trim()
                      ? `${value.trim()}${ruleType === "PERCENTAGE" ? "%" : " USDC"}`
                      : "—"}
                  </span>
                  <span className="mx-1.5 text-[#C9D4EA]">·</span>
                  <span className="text-[#3E4A6B]">
                    {trigger === "SCHEDULED" ? "Scheduled" : "On incoming payment"}
                  </span>
                </span>
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-[#F2F4F8] bg-[#FCFDFF] px-5 py-4 sm:px-6">
          {step > 1 ? (
            <button
              type="button"
              onClick={goBack}
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-medium text-[#3E4A6B] transition-colors hover:bg-[#F2F4F8] disabled:opacity-50"
            >
              <ArrowLeft size={16} /> Back
            </button>
          ) : (
            <span />
          )}

          {step < 3 ? (
            <button
              type="submit"
              disabled={disabled || submitting}
              className="btn-3d min-w-[150px]"
              style={PRIMARY_BTN}
            >
              Continue <ArrowRight size={16} />
            </button>
          ) : (
            <button
              type="submit"
              disabled={disabled || submitting}
              className="btn-3d min-w-[170px]"
              style={PRIMARY_BTN}
            >
              {submitting ? (
                <>
                  <Loader2 size={16} className="animate-spin" /> Creating…
                </>
              ) : (
                <>
                  <Sparkles size={16} /> Create rule
                </>
              )}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
