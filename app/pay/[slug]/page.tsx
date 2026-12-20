// app/pay/[slug]/page.tsx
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
  Moon,
  ShieldCheck,
  Sun,
  Wallet,
} from "lucide-react";
import { formatUSDC } from "@/app/invoices/_components/format";
import { formatNaira, PAJ_NGN_BANK_NAME } from "@/lib/config/pajChains";
import { SETTLEMENT_CHAIN_LABEL } from "@/lib/config/clientChains";
import { useTheme } from "@/app/(app)/_components/theme";
import PayLinkWalletPanel from "./_components/PayLinkWalletPanel";

type UnavailableReason = "NOT_FOUND" | "PAUSED" | "EXPIRED" | "USED_UP";
type PayMethod = "wallet" | "transfer";

interface PublicPaymentLink {
  id: string;
  slug: string;
  orgLegalName: string;
  description: string | null;
  type: "FIXED_AMOUNT" | "OPEN_AMOUNT";
  amount: string | null;
  payable: boolean;
  unavailableReason: UnavailableReason | null;
  lastSession: {
    status: "PENDING" | "CONFIRMED" | "FAILED" | "WRONG_AMOUNT_REFUNDED" | "SWEEPING" | null;
    amountPaid: string | null;
    amountExpected: string | null;
    failureReason: string | null;
    confirmedAt: string | null;
  } | null;
}

interface Session {
  id: string;
  method: "WALLET" | "CARD" | "TRANSFER";
  status: "PENDING" | "SWEEPING" | "CONFIRMED" | "FAILED" | "WRONG_AMOUNT_REFUNDED";
  amountExpected: string;
  amountPaid: string | null;
  failureReason: string | null;
}

interface WalletSession {
  payToAddress: string;
  chain: string;
  amountExpected: string;
}

interface TransferSession {
  paymentLinkPaymentId: string;
  accountNumber: string;
  accountName: string | null;
  bankName: string | null;
  amountNgn: string;
  amountExpected: string;
  expiresAt: string | null;
}

const UNAVAILABLE_MESSAGE: Record<UnavailableReason, string> = {
  NOT_FOUND: "This payment link doesn't exist.",
  PAUSED: "This payment link isn't accepting payments right now.",
  EXPIRED: "This payment link has expired.",
  USED_UP: "This payment link has already been used.",
};

const POLL_INTERVAL_MS = 4000;
const TERMINAL = new Set(["CONFIRMED", "FAILED", "WRONG_AMOUNT_REFUNDED"]);

/* ---------- Shell: subtle background, brand header, theme toggle ---------- */

function PayShell({
  children,
  isDark,
  onToggleTheme,
}: {
  children: ReactNode;
  isDark: boolean;
  onToggleTheme: () => void;
}) {
  return (
    <div className="relative min-h-screen overflow-hidden bg-[#F7F8FB] px-4 py-8 sm:py-12">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -left-24 -top-24 h-72 w-72 animate-[payDrift_16s_ease-in-out_infinite] rounded-full bg-[#DCE9FF] opacity-70 blur-3xl dark:bg-[#16264a] dark:opacity-50 motion-reduce:animate-none" />
        <div className="absolute -right-24 top-1/4 h-80 w-80 animate-[payDrift_20s_ease-in-out_infinite_reverse] rounded-full bg-[#E4E4FF] opacity-60 blur-3xl dark:bg-[#1d2450] dark:opacity-40 motion-reduce:animate-none" />
        <div className="absolute -bottom-24 left-1/4 h-72 w-72 animate-[payDrift_18s_ease-in-out_infinite] rounded-full bg-[#D9F3FF] opacity-60 blur-3xl dark:bg-[#14314a] dark:opacity-40 motion-reduce:animate-none" />
      </div>

      <div className="relative mx-auto w-full max-w-[500px] animate-[payRise_.46s_cubic-bezier(.22,1,.36,1)_both] motion-reduce:animate-none">
        <header className="mb-5 flex items-center justify-between px-1">
          <Image src="/logo.png" alt="Comparta" height={28} width={100} priority />
          <div className="flex items-center gap-2">
            <span className="hidden items-center gap-1.5 rounded-full border border-[#E5E9F2] bg-white/90 px-3 py-1.5 text-[11px] font-medium text-[#5B6B85] backdrop-blur sm:inline-flex">
              <ShieldCheck size={12} aria-hidden="true" className="text-[#2A5CE6]" />
              Secure payment
            </span>
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
              title={isDark ? "Light mode" : "Dark mode"}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#E5E9F2] bg-white text-[#3E4A6B] transition-colors hover:border-[#2A5CE6] hover:text-[#0B1E3F] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2A5CE6]"
            >
              {isDark ? (
                <Sun size={14} aria-hidden="true" />
              ) : (
                <Moon size={14} aria-hidden="true" />
              )}
            </button>
          </div>
        </header>

        {children}

        <p className="mt-4 text-center text-[11px] leading-relaxed text-[#7C8CA6]">
          Payments settle in USDC on {SETTLEMENT_CHAIN_LABEL}. This page updates
          automatically.
        </p>
      </div>
    </div>
  );
}

/* ---------- Paid / unavailable states ---------- */

function PaidCard({
  link,
}: {
  link: PublicPaymentLink;
}) {
  const paid = link.lastSession;
  return (
    <div className="rounded-[28px] border border-[#E5E9F2] bg-white p-6 text-center shadow-[0_28px_70px_-36px_rgba(11,30,63,0.35)] sm:p-8">
      <span className="mx-auto flex h-12 w-12 animate-[payPop_.32s_cubic-bezier(.22,1,.36,1)] items-center justify-center rounded-full bg-emerald-50 text-emerald-600 motion-reduce:animate-none">
        <CheckCircle2 size={24} aria-hidden="true" />
      </span>
      <p className="mt-3.5 text-xs font-medium text-[#7C8CA6]">
        {link.orgLegalName || "Payment link"}
      </p>
      <h2 className="mt-1 text-lg font-semibold text-[#0B1E3F]">
        Payment received. Thank you!
      </h2>
      {link.description && (
        <p className="mt-1.5 text-sm text-[#3E4A6B]">{link.description}</p>
      )}
      <div className="mt-5 space-y-2 rounded-2xl border border-[#E5E9F2] bg-[#FBFCFE] p-4 text-left text-[13px]">
        <div className="flex justify-between gap-4">
          <span className="text-[#7C8CA6]">Amount paid</span>
          <span className="font-semibold tabular-nums text-[#0B1E3F]">
            {formatUSDC(paid?.amountPaid ?? link.amount ?? "0")}
          </span>
        </div>
        {paid?.confirmedAt && (
          <div className="flex justify-between gap-4">
            <span className="text-[#7C8CA6]">Confirmed</span>
            <span className="text-[#0B1E3F]">
              {new Date(paid.confirmedAt).toLocaleString()}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

function NoticeCard({
  title,
  message,
}: {
  title: string;
  message: string;
}) {
  return (
    <div className="rounded-[28px] border border-[#E5E9F2] bg-white px-6 py-12 text-center shadow-[0_28px_70px_-36px_rgba(11,30,63,0.35)]">
      <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#F2F5FA] text-[#7C8CA6]">
        <ShieldCheck size={22} aria-hidden="true" />
      </span>
      <p className="mt-4 text-sm font-semibold text-[#0B1E3F]">{title}</p>
      <p className="mt-1.5 text-xs leading-relaxed text-[#7C8CA6]">{message}</p>
    </div>
  );
}

/* ---------- Page ---------- */

export default function PayLinkPage() {
  const params = useParams<{ slug: string }>();
  const { resolvedTheme, setTheme } = useTheme();
  const isDark = resolvedTheme === "dark";

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", resolvedTheme);
  }, [resolvedTheme]);

  const [link, setLink] = useState<PublicPaymentLink | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [openAmount, setOpenAmount] = useState("");
  const [starting, setStarting] = useState<PayMethod | null>(null);
  const [startError, setStartError] = useState<string | null>(null);

  const [walletSession, setWalletSession] = useState<WalletSession | null>(null);
  const [transferSession, setTransferSession] = useState<TransferSession | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [pendingMethod, setPendingMethod] = useState<PayMethod | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [copiedAccount, setCopiedAccount] = useState(false);
  const accountCopyTimer = useRef<number | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const esRef = useRef<EventSource | null>(null);

  useEffect(() => {
    return () => {
      if (accountCopyTimer.current !== null) {
        window.clearTimeout(accountCopyTimer.current);
      }
    };
  }, []);

  useEffect(() => {
    fetch(`/api/pay/${params.slug}`, { cache: "no-store" })
      .then((res) => res.json())
      .then((data) => {
        if (data.paymentLink) {
          setLink(data.paymentLink);
        } else {
          setLoadError(data.error ?? "Failed to load payment link");
        }
      })
      .catch(() => setLoadError("Failed to load payment link"))
      .finally(() => setLoading(false));
  }, [params.slug]);

  const refreshSession = useCallback(async () => {
    if (!sessionId) return;
    try {
      const res = await fetch(`/api/pay/${params.slug}/session/${sessionId}`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = await res.json();
      if (data.session) setSession(data.session);
    } catch {
      // transient — the polling effects keep trying
    }
  }, [params.slug, sessionId]);

  // Bank-transfer path: poll session status until Paj's webhook confirms it
  useEffect(() => {
    if (!sessionId || pendingMethod !== "transfer") return;

    let stopped = false;

    async function poll() {
      if (stopped) return;
      try {
        const res = await fetch(`/api/pay/${params.slug}/session/${sessionId}`, {
          cache: "no-store",
        });
        if (!res.ok || stopped) return;
        const data = await res.json();
        setSession(data.session);
        if (TERMINAL.has(data.session.status)) {
          stopped = true;
          if (pollRef.current) {
            clearInterval(pollRef.current);
            pollRef.current = null;
          }
        }
      } catch {
        // keep polling
      }
    }

    poll();
    pollRef.current = setInterval(poll, POLL_INTERVAL_MS);
    return () => {
      stopped = true;
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, [sessionId, pendingMethod, params.slug]);

  // Wallet path: SSE + polling fallback
  useEffect(() => {
    if (!sessionId || pendingMethod !== "wallet") return;

    let stopped = false;
    const es = new EventSource(`/api/pay/${params.slug}/session/${sessionId}/stream`);
    esRef.current = es;

    es.onmessage = (e) => {
      const data = JSON.parse(e.data);
      setSession((prev) => ({ ...(prev ?? {}), ...data }) as Session);
      if (TERMINAL.has(data.status)) {
        stopped = true;
        es.close();
      }
    };
    es.onerror = () => {
      // EventSource auto-reconnects on transient drops
    };

    const pollId = setInterval(async () => {
      if (stopped) return;
      try {
        const res = await fetch(`/api/pay/${params.slug}/session/${sessionId}`, {
          cache: "no-store",
        });
        if (!res.ok || stopped) return;
        const data = await res.json();
        setSession(data.session);
        if (TERMINAL.has(data.session.status)) {
          stopped = true;
          clearInterval(pollId);
          es.close();
        }
      } catch {
        // ignore
      }
    }, POLL_INTERVAL_MS);

    return () => {
      stopped = true;
      clearInterval(pollId);
      es.close();
      esRef.current = null;
    };
  }, [sessionId, pendingMethod, params.slug]);

  function resolveAmount(): string | undefined {
    if (!link) return undefined;
    return link.type === "FIXED_AMOUNT" ? undefined : openAmount.trim();
  }

  function resetCheckout() {
    setSessionId(null);
    setSession(null);
    setWalletSession(null);
    setTransferSession(null);
    setPendingMethod(null);
    setStartError(null);
    setCopiedAccount(false);
  }

  async function handlePayWithWallet() {
    setStartError(null);
    if (link?.type === "OPEN_AMOUNT" && !openAmount.trim()) {
      setStartError("Enter an amount to pay.");
      return;
    }
    setStarting("wallet");
    try {
      const res = await fetch(`/api/pay/${params.slug}/wallet`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount: resolveAmount() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStartError(data.error ?? "Could not start checkout");
        return;
      }
      setWalletSession(data.session);
      setSessionId(data.session.paymentLinkPaymentId);
      setPendingMethod("wallet");
    } catch {
      setStartError("Could not start checkout");
    } finally {
      setStarting(null);
    }
  }

  async function handlePayWithTransfer() {
    setStartError(null);
    if (link?.type === "OPEN_AMOUNT" && !openAmount.trim()) {
      setStartError("Enter an amount to pay.");
      return;
    }
    setStarting("transfer");
    try {
      const res = await fetch(`/api/pay/${params.slug}/transfer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount: resolveAmount() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStartError(data.error ?? "Could not start checkout");
        return;
      }
      setTransferSession(data.session);
      setSessionId(data.session.paymentLinkPaymentId);
      setPendingMethod("transfer");
    } catch {
      setStartError("Could not start checkout");
    } finally {
      setStarting(null);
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

  const toggleTheme = () => setTheme(isDark ? "light" : "dark");

  // ── loading ─────────────────────────────────────────────────────────

  if (loading) {
    return (
      <PayShell isDark={isDark} onToggleTheme={toggleTheme}>
        <div
          className="rounded-[28px] border border-[#E5E9F2] bg-white p-6 shadow-[0_28px_70px_-36px_rgba(11,30,63,0.35)] sm:p-7"
          role="status"
          aria-busy="true"
          aria-label="Loading payment link"
        >
          <div className="space-y-2">
            <div className="h-2.5 w-24 animate-pulse rounded bg-[#E5E9F2]" />
            <div className="h-3.5 w-40 animate-pulse rounded bg-[#E5E9F2]" />
          </div>
          <div className="mt-6 space-y-2.5">
            <div className="h-9 w-40 animate-pulse rounded-lg bg-[#E5E9F2]" />
            <div className="h-3 w-28 animate-pulse rounded bg-[#E5E9F2]" />
          </div>
          <div className="mt-7 grid grid-cols-2 gap-2.5 border-t border-dashed border-[#E5E9F2] pt-5">
            <div className="h-[62px] animate-pulse rounded-2xl bg-[#E5E9F2]" />
            <div className="h-[62px] animate-pulse rounded-2xl bg-[#E5E9F2]" />
          </div>
        </div>
      </PayShell>
    );
  }

  // ── load error ──────────────────────────────────────────────────────

  if (loadError || !link) {
    return (
      <PayShell isDark={isDark} onToggleTheme={toggleTheme}>
        <NoticeCard
          title="Payment link unavailable"
          message={loadError ?? "Failed to load payment link"}
        />
      </PayShell>
    );
  }

  // ── paid link ───────────────────────────────────────────────────────

  if (
    !link.payable &&
    (link.unavailableReason === "USED_UP" || link.unavailableReason === "EXPIRED") &&
    link.lastSession?.status === "CONFIRMED"
  ) {
    return (
      <PayShell isDark={isDark} onToggleTheme={toggleTheme}>
        <PaidCard link={link} />
      </PayShell>
    );
  }

  // ── not payable ─────────────────────────────────────────────────────

  if (!link.payable) {
    return (
      <PayShell isDark={isDark} onToggleTheme={toggleTheme}>
        <NoticeCard
          title={link.orgLegalName || "Payment link"}
          message={UNAVAILABLE_MESSAGE[link.unavailableReason ?? "NOT_FOUND"]}
        />
      </PayShell>
    );
  }

  // ── payable ─────────────────────────────────────────────────────────

  const sessionActive = Boolean(sessionId) || session !== null;
  const isTerminalFailure =
    session?.status === "FAILED" || session?.status === "WRONG_AMOUNT_REFUNDED";

  const tileBase =
    "group flex h-full w-full items-center gap-3 rounded-2xl border p-3 text-left transition-all duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2A5CE6] disabled:cursor-not-allowed disabled:opacity-50 sm:p-3.5";
  const tileIdle =
    "border-[#E5E9F2] bg-white hover:-translate-y-0.5 hover:border-[#C9D4E8] hover:shadow-[0_12px_26px_-20px_rgba(11,30,63,0.4)]";

  return (
    <PayShell isDark={isDark} onToggleTheme={toggleTheme}>
      <div className="overflow-hidden rounded-[28px] border border-[#E5E9F2] bg-white shadow-[0_28px_70px_-36px_rgba(11,30,63,0.35)]">
        {/* Header */}
        <div className="relative px-5 pb-5 pt-6 sm:px-7">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-[#EEF4FF] to-transparent dark:from-[#16264a]"
          />
          <div className="relative">
            <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#7C8CA6]">
              Pay {link.orgLegalName || "merchant"}
            </p>
            {link.description && (
              <p className="mt-1.5 text-sm leading-relaxed text-[#3E4A6B]">
                {link.description}
              </p>
            )}

            {link.type === "FIXED_AMOUNT" ? (
              <p className="mt-4 text-[36px] font-bold leading-none tracking-[-0.035em] text-[#0B1E3F] tabular-nums sm:text-[42px]">
                {formatUSDC(link.amount ?? "0")}
              </p>
            ) : (
              <div className="mt-4">
                <label
                  htmlFor="amount"
                  className="block text-[11px] font-semibold uppercase tracking-[0.08em] text-[#7C8CA6]"
                >
                  Amount (USDC)
                </label>
                <div className="mt-1.5 flex items-center gap-2 rounded-xl border border-[#E5E9F2] bg-[#FBFCFE] px-4 focus-within:border-[#2A5CE6]">
                  <input
                    id="amount"
                    type="text"
                    inputMode="decimal"
                    value={openAmount}
                    onChange={(e) => setOpenAmount(e.target.value)}
                    disabled={sessionActive}
                    placeholder="0.00"
                    className="w-full bg-transparent py-3 text-2xl font-semibold text-[#0B1E3F] tabular-nums outline-none placeholder:text-[#9AA6BC] disabled:opacity-60"
                  />
                  <span className="text-xs font-semibold text-[#7C8CA6]">USDC</span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Checkout */}
        <div className="border-t border-dashed border-[#E5E9F2] px-5 py-5 sm:px-7">
          {startError && (
            <div
              role="alert"
              className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs leading-relaxed text-red-700"
            >
              {startError}
            </div>
          )}

          {/* Session status */}
          {session?.status === "CONFIRMED" && sessionId && (
            <div className="space-y-3">
              <div className="flex animate-[payPop_.32s_cubic-bezier(.22,1,.36,1)] items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3.5 motion-reduce:animate-none">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
                  <Check size={17} strokeWidth={3} aria-hidden="true" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-emerald-900">
                    Payment received
                  </p>
                  <p className="mt-0.5 text-xs text-emerald-700">Thank you!</p>
                </div>
              </div>
              <a
                href={`/api/pay/${params.slug}/session/${sessionId}/receipt`}
                className="btn-3d btn-3d--neutral block w-full text-center"
                download
              >
                Download receipt (PDF)
              </a>
            </div>
          )}

          {session?.status === "SWEEPING" && (
            <div className="mb-4 flex items-center gap-3 rounded-2xl border border-[#E5E9F2] bg-[#FBFCFE] px-4 py-3.5">
              <Loader2 size={16} className="animate-spin text-[#2A5CE6]" aria-hidden="true" />
              <div>
                <p className="text-sm font-semibold text-[#0B1E3F]">
                  Payment detected
                </p>
                <p className="mt-0.5 text-xs text-[#7C8CA6]">Confirming on {SETTLEMENT_CHAIN_LABEL}…</p>
              </div>
            </div>
          )}

          {session?.status === "FAILED" && (
            <div className="mb-4 space-y-3">
              <div
                role="alert"
                className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3.5 text-xs leading-relaxed text-red-700"
              >
                {session.failureReason ?? "This payment failed. Please try again."}
              </div>
              <button
                type="button"
                onClick={resetCheckout}
                className="btn-3d btn-3d--neutral w-full"
              >
                Try again
              </button>
            </div>
          )}

          {session?.status === "WRONG_AMOUNT_REFUNDED" && (
            <div className="mb-4 space-y-3">
              <div
                role="alert"
                className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3.5 text-xs leading-relaxed text-amber-700"
              >
                The amount received didn&apos;t match what was expected and has been
                refunded.
              </div>
              <button
                type="button"
                onClick={resetCheckout}
                className="btn-3d btn-3d--neutral w-full"
              >
                Try again
              </button>
            </div>
          )}

          {/* Method picker */}
          {!sessionId && !session && (
            <div className="animate-[payRise_.4s_cubic-bezier(.22,1,.36,1)_both] motion-reduce:animate-none">
              <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#7C8CA6]">
                Choose how to pay
              </p>
              <div
                role="group"
                aria-label="Payment method"
                className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2"
              >
                <button
                  type="button"
                  onClick={handlePayWithWallet}
                  disabled={starting !== null}
                  className={`${tileBase} ${tileIdle}`}
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#F2F5FA] text-[#3E4A6B] transition-colors group-hover:bg-[#EEF4FF] group-hover:text-[#2A5CE6]">
                    {starting === "wallet" ? (
                      <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                    ) : (
                      <Wallet size={16} aria-hidden="true" />
                    )}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[13px] font-semibold leading-tight text-[#0B1E3F]">
                      {starting === "wallet" ? "Starting…" : "Pay from a wallet"}
                    </span>
                    <span className="mt-0.5 block text-[11px] text-[#7C8CA6]">
                      USDC · {SETTLEMENT_CHAIN_LABEL} + more
                    </span>
                  </span>
                </button>

                <button
                  type="button"
                  onClick={handlePayWithTransfer}
                  disabled={starting !== null}
                  className={`${tileBase} ${tileIdle}`}
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#F2F5FA] text-[#3E4A6B] transition-colors group-hover:bg-[#EEF4FF] group-hover:text-[#2A5CE6]">
                    {starting === "transfer" ? (
                      <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                    ) : (
                      <Landmark size={16} aria-hidden="true" />
                    )}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[13px] font-semibold leading-tight text-[#0B1E3F]">
                      {starting === "transfer" ? "Starting…" : "Pay with fiat"}
                    </span>
                    <span className="mt-0.5 block text-[11px] text-[#7C8CA6]">
                      Bank transfer
                    </span>
                  </span>
                </button>
              </div>
              <p className="mt-3 text-center text-[11px] leading-relaxed text-[#7C8CA6]">
                {link.type === "OPEN_AMOUNT"
                  ? "Enter an amount above, then choose how you want to pay."
                  : "Pick wallet or bank transfer. Both settle automatically."}
              </p>
            </div>
          )}

          {/* Wallet step */}
          {walletSession &&
            pendingMethod === "wallet" &&
            !isTerminalFailure &&
            session?.status !== "CONFIRMED" &&
            (session === null || session.status === "PENDING" || session.status === "SWEEPING") && (
              <div
                key="wallet-step"
                className="animate-[payPanelIn_.28s_cubic-bezier(.22,1,.36,1)] motion-reduce:animate-none"
              >
                <PayLinkWalletPanel
                  address={walletSession.payToAddress}
                  amount={walletSession.amountExpected}
                  amountLabel={formatUSDC(walletSession.amountExpected)}
                  onSent={() => {
                    void refreshSession();
                  }}
                />
              </div>
            )}

          {/* Fiat step */}
          {transferSession &&
            pendingMethod === "transfer" &&
            !isTerminalFailure &&
            session?.status !== "CONFIRMED" &&
            (session === null || session.status === "PENDING" || session.status === "SWEEPING") && (
              <div
                key="fiat-step"
                className="animate-[payPanelIn_.28s_cubic-bezier(.22,1,.36,1)] motion-reduce:animate-none"
              >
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
                <p className="mt-3 text-[11px] leading-relaxed text-[#7C8CA6]">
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
            )}
        </div>
      </div>
    </PayShell>
  );
}
