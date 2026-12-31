// app/components/PajKycPanel.tsx
//
// Per-user identity verification with Paj Cash (BVN/NIN -> WhatsApp OTP).
// Used on Settings -> Account limits and inline in the bank-deposit flow.
//
// Sensitive-data handling in the browser:
//   - BVN/NIN and OTP live only in local component state. They are cleared as
//     soon as the request body is serialized, before the fetch resolves.
//   - Nothing is written to localStorage/sessionStorage/cookies or logs.
//   - The BVN/NIN field is masked by default and has autocomplete disabled.
//   - Server responses never contain the ID number, code, or Paj bio.

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import type {
  PajKycDeclineCode,
  PajKycIdType,
  PajKycView,
} from "@/lib/paj/kycTypes";

interface PajKycPanelProps {
  /** Called once the verification status becomes VERIFIED. */
  onVerified?: () => void;
  /** Hide the outer heading when embedded inside another card. */
  embedded?: boolean;
  /** Optional class for the outer wrapper. */
  className?: string;
}

const EMPTY_VIEW: PajKycView = {
  status: "UNVERIFIED",
  tier: null,
  verifiedAt: null,
  declineCode: null,
  maskedPhone: null,
  sessionExpiresAt: null,
  sessionActive: false,
};

function digitsOnly(value: string, max: number): string {
  return value.replace(/\D/g, "").slice(0, max);
}

function declineMessage(code: PajKycDeclineCode | null): string {
  switch (code) {
    case "ATTEMPTS_EXCEEDED":
      return "Too many incorrect codes were entered. Try again after 24 hours or contact support.";
    case "ALREADY_LINKED":
      return "These details are already linked to another verification. Contact support if you need help.";
    case "ID_NOT_VERIFIED":
      return "We couldn't verify those details. Check your BVN/NIN and try again.";
    default:
      return "Verification wasn't completed. You can try again.";
  }
}

function formatExpiry(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const minutes = Math.max(0, Math.round((date.getTime() - Date.now()) / 60000));
  if (minutes <= 1) return "less than a minute";
  return `about ${minutes} minutes`;
}

function StatusBadge({ status }: { status: PajKycView["status"] }) {
  if (status === "VERIFIED") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
        <ShieldCheck size={13} /> Verified
      </span>
    );
  }
  if (status === "IN_REVIEW") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-700">
        <Loader2 size={13} className="animate-spin" /> In review
      </span>
    );
  }
  if (status === "DECLINED") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-red-50 px-3 py-1 text-xs font-semibold text-red-700">
        <AlertCircle size={13} /> Not verified
      </span>
    );
  }
  if (status === "OTP_SENT") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F2F4F8] px-3 py-1 text-[10px] font-semibold text-[#3E4A6B]">
        <Lock size={13} /> Code sent
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F2F4F8] px-3 py-1 text-[10px] font-semibold text-[#7C8CA6]">
      Not started
    </span>
  );
}

function PhoneChangeOption({
  busy,
  disabled,
  error,
  onStart,
}: {
  busy: boolean;
  disabled?: boolean;
  error: string | null;
  onStart: () => void;
}) {
  return (
    <div className="rounded-xl border border-dashed border-[#D5DCEA] px-3.5 py-3">
      <p className="text-xs font-semibold text-[#0B1E3F]">
        Need to use a different phone number?
      </p>
      <p className="mt-0.5 text-[11px] leading-relaxed text-[#7C8CA6]">
        Paj Cash sends the code to the phone on your BVN/NIN record. If you no
        longer use that number, continue on Paj Cash&apos;s secure page with a
        different Nigerian number.
      </p>
      <button
        type="button"
        onClick={onStart}
        disabled={busy || disabled}
        className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-[#2A5CE6] underline underline-offset-4 hover:text-[#1A3FA8] disabled:opacity-60"
      >
        {busy ? "Opening Paj Cash…" : "Use a different phone number"}
      </button>
      {error && (
        <p
          role="alert"
          className="mt-2 rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
        >
          {error}
        </p>
      )}
    </div>
  );
}

export default function PajKycPanel({
  onVerified,
  embedded = false,
  className = "",
}: PajKycPanelProps) {
  const [view, setView] = useState<PajKycView | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const [idType, setIdType] = useState<PajKycIdType>("BVN");
  const [idNumber, setIdNumber] = useState("");
  const [showId, setShowId] = useState(false);
  const [consent, setConsent] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [otp, setOtp] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [openingPhoneChange, setOpeningPhoneChange] = useState(false);
  const [phoneChangeError, setPhoneChangeError] = useState<string | null>(null);

  const notifiedVerified = useRef(false);
  const onVerifiedRef = useRef(onVerified);
  useEffect(() => {
    onVerifiedRef.current = onVerified;
  }, [onVerified]);

  const load = useCallback(async (refresh = false) => {
    if (refresh) setRefreshing(true);
    else setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/paj/kyc${refresh ? "?refresh=1" : ""}`, {
        cache: "no-store",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setLoadError(data?.error ?? "Couldn't load verification status.");
        return;
      }
      const next = (data?.verification ?? EMPTY_VIEW) as PajKycView;
      setView(next);
      if (next.status === "VERIFIED" && !notifiedVerified.current) {
        notifiedVerified.current = true;
        onVerifiedRef.current?.();
      }
    } catch {
      setLoadError("Couldn't load verification status.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      let returningFromPaj = false;
      try {
        const params = new URLSearchParams(window.location.search);
        if (params.get("kyc") === "return") {
          returningFromPaj = true;
          params.delete("kyc");
          const query = params.toString();
          window.history.replaceState(
            null,
            "",
            `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`
          );
        }
      } catch {
        // Ignore URL cleanup failures; the panel still loads.
      }
      try {
        let res = await fetch(
          `/api/paj/kyc${returningFromPaj ? "?refresh=1" : ""}`,
          { cache: "no-store" }
        );
        if (!res.ok && returningFromPaj) {
          // A webhook may already have updated local state even if the live
          // refresh failed, so fall back to the stored verification.
          res = await fetch("/api/paj/kyc", { cache: "no-store" });
        }
        const data = await res.json().catch(() => null);
        if (cancelled) return;
        if (!res.ok) {
          setLoadError(data?.error ?? "Couldn't load verification status.");
          return;
        }
        const next = (data?.verification ?? EMPTY_VIEW) as PajKycView;
        setView(next);
        if (next.status === "VERIFIED" && !notifiedVerified.current) {
          notifiedVerified.current = true;
          onVerifiedRef.current?.();
        }
      } catch {
        if (!cancelled) setLoadError("Couldn't load verification status.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleStart(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setPhoneChangeError(null);
    if (idNumber.length !== 11) {
      setError("Enter your 11-digit BVN or NIN.");
      return;
    }
    if (!consent) {
      setError("Confirm the verification notice to continue.");
      return;
    }

    // Serialize before clearing so the secret does not linger in React state
    // while the request is in flight.
    const payload = JSON.stringify({ idType, idNumber, consent: true });
    setIdNumber("");
    setShowId(false);
    setConsent(false);
    setStarting(true);
    try {
      const res = await fetch("/api/paj/kyc", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
        cache: "no-store",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.error ?? "Couldn't start verification. Please try again.");
        return;
      }
      const next = data?.verification as PajKycView;
      setView(next);
      if (next?.status === "VERIFIED" && !notifiedVerified.current) {
        notifiedVerified.current = true;
        onVerifiedRef.current?.();
      }
    } catch {
      setError("Couldn't start verification. Please try again.");
    } finally {
      setStarting(false);
    }
  }

  async function handleVerify(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setPhoneChangeError(null);
    if (!/^\d{4,8}$/.test(otp)) {
      setError("Enter the code sent to your phone.");
      return;
    }
    const payload = JSON.stringify({ otp });
    setOtp("");
    setVerifying(true);
    try {
      const res = await fetch("/api/paj/kyc/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
        cache: "no-store",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.error ?? "That code didn't work. Try again.");
        if (data?.code === "KYC_SESSION_EXPIRED") await load(false);
        return;
      }
      const next = data?.verification as PajKycView;
      setView(next);
      if (next?.status === "VERIFIED" && !notifiedVerified.current) {
        notifiedVerified.current = true;
        onVerifiedRef.current?.();
      }
    } catch {
      setError("Couldn't verify that code. Please try again.");
    } finally {
      setVerifying(false);
    }
  }

  async function handleResend() {
    setError(null);
    setNotice(null);
    setPhoneChangeError(null);
    setResending(true);
    try {
      const res = await fetch("/api/paj/kyc/resend", {
        method: "POST",
        cache: "no-store",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.error ?? "Couldn't resend the code yet.");
        if (data?.code === "KYC_SESSION_EXPIRED") await load(false);
        return;
      }
      const next = data?.verification as PajKycView;
      setView(next);
      setNotice(
        next?.maskedPhone
          ? `We sent a new code to ${next.maskedPhone}.`
          : "We sent a new code to your registered phone."
      );
    } catch {
      setError("Couldn't resend the code yet.");
    } finally {
      setResending(false);
    }
  }

  async function handlePhoneChange() {
    setError(null);
    setNotice(null);
    setPhoneChangeError(null);
    setOpeningPhoneChange(true);
    try {
      const res = await fetch("/api/paj/kyc/link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ returnTo: window.location.pathname }),
        cache: "no-store",
      });
      const data = await res.json().catch(() => null);
      const url = data?.link?.url;
      if (!res.ok || typeof url !== "string" || !url) {
        setPhoneChangeError(
          data?.error ??
            "Couldn't open the phone-number change page. Please try again."
        );
        return;
      }
      window.location.assign(url);
    } catch {
      setPhoneChangeError(
        "Couldn't open the phone-number change page. Please try again."
      );
    } finally {
      setOpeningPhoneChange(false);
    }
  }

  function resetForRetry() {
    setError(null);
    setNotice(null);
    setPhoneChangeError(null);
    setView({ ...EMPTY_VIEW, status: "UNVERIFIED" });
  }

  const wrapperClass = embedded
    ? "min-w-0"
    : "min-w-0 rounded-2xl border border-[#E5E9F2] bg-white p-5";
  const status = view?.status ?? "UNVERIFIED";
  const otpPending = status === "OTP_SENT" && Boolean(view?.sessionActive);

  if (loading) {
    return (
      <div className={`${wrapperClass} ${className}`}>
        <div className="flex items-center gap-2 text-sm text-[#7C8CA6]">
          <Loader2 size={15} className="animate-spin" />
          Loading identity verification…
        </div>
      </div>
    );
  }

  if (loadError && !view) {
    return (
      <div className={`${wrapperClass} ${className}`}>
        <p className="text-sm text-[#3E4A6B]">{loadError}</p>
        <button
          type="button"
          onClick={() => void load(false)}
          className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-[#0B1E3F] underline underline-offset-4 hover:text-[#3E4A6B]"
        >
          <RefreshCw size={14} /> Try again
        </button>
      </div>
    );
  }

  const current = view ?? EMPTY_VIEW;

  return (
    <div className={`${wrapperClass} ${className}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          {!embedded && (
            <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-[#0B1E3F]">
              <ShieldCheck size={16} className="text-[#0B1E3F]" />
              Identity verification
            </h2>
          )}
          <p className="mt-0.5 text-xs text-[#7C8CA6]">Powered by Paj Cash.</p>
        </div>
        <span className="shrink-0">
          <StatusBadge status={status} />
        </span>
      </div>

      {status === "VERIFIED" && (
        <div className="mt-4 rounded-xl border border-emerald-100 bg-emerald-50 px-4 py-3">
          <p className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-800">
            <CheckCircle2 size={15} /> Your identity is verified
          </p>
          <p className="mt-0.5 text-xs text-emerald-700">
            {current.tier !== null ? `Verification tier ${current.tier}. ` : ""}
            You can use bank-transfer deposits.
          </p>
        </div>
      )}

      {status === "IN_REVIEW" && (
        <div className="mt-4 space-y-3 rounded-xl border border-amber-100 bg-amber-50 px-4 py-3">
          <p className="text-sm font-semibold text-amber-800">
            Your verification is under review
          </p>
          <p className="text-xs text-amber-700">
            Paj Cash is reviewing your details. We&apos;ll update this page when
            a decision is made.
          </p>
          <button
            type="button"
            onClick={() => void load(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-900 hover:underline disabled:opacity-60"
          >
            <RefreshCw size={13} className={refreshing ? "animate-spin" : ""} />
            {refreshing ? "Checking…" : "Check status"}
          </button>
        </div>
      )}

      {status === "DECLINED" && (
        <div className="mt-4 space-y-3 rounded-xl border border-red-100 bg-red-50 px-4 py-3">
          <p className="inline-flex items-center gap-1.5 text-sm font-semibold text-red-800">
            <AlertCircle size={15} /> Verification not completed
          </p>
          <p className="text-xs leading-relaxed text-red-700">
            {declineMessage(current.declineCode)}
          </p>
          {current.declineCode !== "ATTEMPTS_EXCEEDED" &&
            current.declineCode !== "ALREADY_LINKED" && (
              <button
                type="button"
                onClick={resetForRetry}
                className="btn-3d btn-3d--sm btn-3d--neutral"
              >
                Try again
              </button>
            )}
        </div>
      )}

      {otpPending && (
        <form onSubmit={handleVerify} className="mt-4 space-y-3">
          <div className="rounded-xl border border-[#E5E9F2] bg-[#F7F8FB] px-4 py-3 text-xs leading-relaxed text-[#3E4A6B]">
            We sent a one-time code to{" "}
            <span className="font-semibold text-[#0B1E3F]">
              {current.maskedPhone ?? "the phone linked to your BVN/NIN"}
            </span>
            .{" "}
            {current.sessionExpiresAt && (
              <>It expires in {formatExpiry(current.sessionExpiresAt)}. </>
            )}
            Never share this code with anyone, including Comparta support.
          </div>

          <div>
            <label
              htmlFor="paj-kyc-otp"
              className="mb-1.5 block text-xs font-semibold text-[#0B1E3F]"
            >
              Verification code
            </label>
            <input
              id="paj-kyc-otp"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              maxLength={8}
              value={otp}
              onChange={(e) => setOtp(digitsOnly(e.target.value, 8))}
              placeholder="Enter code"
              disabled={verifying}
              className="w-full rounded-xl border border-[#E5E9F2] px-4 py-2.5 text-base tracking-[0.25em] text-[#0B1E3F] focus:border-[#0B1E3F] focus:outline-none disabled:opacity-60 sm:text-sm"
            />
          </div>

          {notice && (
            <p className="text-xs font-medium text-emerald-700">{notice}</p>
          )}
          {error && (
            <p
              role="alert"
              className="rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
            >
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={verifying || otp.length < 4}
              className="btn-3d btn-3d--sm disabled:opacity-60"
              style={
                {
                  "--btn-bg": "#2A5CE6",
                  "--btn-bg-hover": "#2450d1",
                  "--btn-edge": "#1A3FA8",
                  "--btn-edge-hover": "#17358f",
                  color: "#ffffff",
                } as React.CSSProperties
              }
            >
              {verifying ? "Verifying…" : "Verify"}
            </button>
            <button
              type="button"
              onClick={() => void handleResend()}
              disabled={resending || verifying}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0B1E3F] underline underline-offset-4 hover:text-[#3E4A6B] disabled:opacity-60"
            >
              <RefreshCw size={13} className={resending ? "animate-spin" : ""} />
              {resending ? "Sending…" : "Resend code"}
            </button>
          </div>

          <PhoneChangeOption
            busy={openingPhoneChange}
            disabled={verifying || resending}
            error={phoneChangeError}
            onStart={() => void handlePhoneChange()}
          />
        </form>
      )}

      {(status === "UNVERIFIED" ||
        status === "DECLINED" ||
        (status === "OTP_SENT" && !otpPending)) && (
        <form onSubmit={handleStart} className="mt-4 space-y-4" autoComplete="off">
          {status === "OTP_SENT" && !otpPending && (
            <p className="rounded-xl border border-amber-100 bg-amber-50 px-4 py-3 text-xs text-amber-800">
              Your previous code expired. Start a new verification to get a
              fresh code.
            </p>
          )}

          <div>
            <span className="mb-1.5 block text-xs font-semibold text-[#0B1E3F]">
              ID type
            </span>
            <div className="grid grid-cols-2 gap-1 rounded-xl bg-[#FAF9F6] p-1">
              {(["BVN", "NIN"] as const).map((type) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => setIdType(type)}
                  aria-pressed={idType === type}
                  className={`min-w-0 rounded-lg px-2 py-2 text-center text-xs font-semibold leading-snug transition-colors sm:px-3 ${
                    idType === type
                      ? "bg-white text-[#0B1E3F] shadow-sm"
                      : "text-[#7C8CA6] hover:text-[#3E4A6B]"
                  }`}
                >
                  {type === "BVN" ? "BVN (Bank Verification Number)" : "NIN (National ID)"}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label
              htmlFor="paj-kyc-id"
              className="mb-1.5 block text-xs font-semibold text-[#0B1E3F]"
            >
              {idType === "BVN" ? "BVN" : "NIN"}
            </label>
            <div className="relative">
              <input
                id="paj-kyc-id"
                type={showId ? "text" : "password"}
                inputMode="numeric"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                maxLength={11}
                value={idNumber}
                onChange={(e) => setIdNumber(digitsOnly(e.target.value, 11))}
                placeholder={idType === "BVN" ? "11-digit BVN" : "11-digit NIN"}
                aria-describedby="paj-kyc-id-help"
                className="w-full rounded-xl border border-[#E5E9F2] py-2.5 pl-4 pr-11 text-base tracking-wider text-[#0B1E3F] focus:border-[#0B1E3F] focus:outline-none sm:text-sm"
              />
              <button
                type="button"
                onClick={() => setShowId((value) => !value)}
                aria-label={showId ? "Hide ID number" : "Show ID number"}
                aria-pressed={showId}
                className="absolute right-2.5 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-[#7C8CA6] hover:bg-[#F2F4F8] hover:text-[#0B1E3F]"
              >
                {showId ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
            <p id="paj-kyc-id-help" className="mt-1.5 text-[11px] leading-relaxed text-[#7C8CA6]">
              Sent securely to Paj Cash for this check. Comparta never stores or
              logs your BVN/NIN.
            </p>
          </div>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[#E5E9F2] bg-[#FAFBFC] px-3.5 py-3">
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-[#C6D0E0] accent-[#0B1E3F]"
            />
            <span className="text-xs leading-relaxed text-[#3E4A6B]">
              I agree to share my {idType} with Paj Cash to verify my identity.
              Paj Cash will send a one-time code to the phone number linked to
              it. See our{" "}
              <Link href="/terms" className="font-semibold text-[#0B1E3F] underline underline-offset-4">
                Terms
              </Link>
              .
            </span>
          </label>

          {error && (
            <p
              role="alert"
              className="rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
            >
              {error}
            </p>
          )}
          {loadError && (
            <p className="text-xs font-medium text-red-700">{loadError}</p>
          )}

          <button
            type="submit"
            disabled={starting || idNumber.length !== 11 || !consent}
            className="btn-3d w-full disabled:opacity-60"
            style={
              {
                "--btn-bg": "#2A5CE6",
                "--btn-bg-hover": "#2450d1",
                "--btn-edge": "#1A3FA8",
                "--btn-edge-hover": "#17358f",
                color: "#ffffff",
              } as React.CSSProperties
            }
          >
            {starting ? "Sending code…" : "Send verification code"}
          </button>

          <PhoneChangeOption
            busy={openingPhoneChange}
            disabled={starting}
            error={phoneChangeError}
            onStart={() => void handlePhoneChange()}
          />
        </form>
      )}
    </div>
  );
}
