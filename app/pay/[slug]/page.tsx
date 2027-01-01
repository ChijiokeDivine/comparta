// app/pay/[slug]/page.tsx
"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useParams } from "next/navigation";
import {
  Check,
  CheckCircle2,
  Landmark,
  Loader2,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
  Wallet,
} from "lucide-react";
import { formatUSDC } from "@/app/invoices/_components/format";
import { SETTLEMENT_CHAIN_LABEL } from "@/lib/config/clientChains";
import { useTheme } from "@/app/(app)/_components/theme";
import PayLinkWalletPanel from "./_components/PayLinkWalletPanel";

type UnavailableReason = "NOT_FOUND" | "PAUSED" | "EXPIRED" | "USED_UP";
type PayMethod = "wallet";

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

const UNAVAILABLE_MESSAGE: Record<UnavailableReason, string> = {
  NOT_FOUND: "This payment link doesn't exist.",
  PAUSED: "This payment link isn't accepting payments right now.",
  EXPIRED: "This payment link has expired.",
  USED_UP: "This payment link has already been used.",
};

const POLL_INTERVAL_MS = 4000;
const TERMINAL = new Set(["CONFIRMED", "FAILED", "WRONG_AMOUNT_REFUNDED"]);

/* ---------- Shell ---------- */

function PayShell({
  children,
  isDark,
  onToggleTheme,
  wide = false,
}: {
  children: ReactNode;
  isDark: boolean;
  onToggleTheme: () => void;
  wide?: boolean;
}) {
  return (
    <div className="min-h-screen bg-[#F7F8FB] px-4 py-8 sm:py-12">
      <div
        className={`mx-auto w-full animate-[payRise_.4s_cubic-bezier(.22,1,.36,1)_both] transition-[max-width] duration-300 ease-out motion-reduce:animate-none motion-reduce:transition-none ${
          wide ? "max-w-[820px]" : "max-w-[460px]"
        }`}
      >
        <header className="mb-5 flex items-center justify-between px-1">
          <Image src="/logo.png" alt="Comparta" height={28} width={100} priority />
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
            title={isDark ? "Light mode" : "Dark mode"}
            className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-[#E5E9F2] bg-white text-[#3E4A6B] transition-all duration-200 hover:border-[#2A5CE6] hover:text-[#0B1E3F] active:scale-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2A5CE6]"
          >
            {isDark ? (
              <Sun size={14} aria-hidden="true" />
            ) : (
              <Moon size={14} aria-hidden="true" />
            )}
          </button>
        </header>

        {children}
      </div>
    </div>
  );
}

/* ---------- Paid / unavailable ---------- */

function PaidCard({ link }: { link: PublicPaymentLink }) {
  const paid = link.lastSession;
  return (
    <div className="animate-[payRise_.4s_cubic-bezier(.22,1,.36,1)_both] rounded-xl border border-[#E5E9F2] bg-white p-6 text-center motion-reduce:animate-none">
      <span className="mx-auto flex h-11 w-11 animate-[payPop_.32s_cubic-bezier(.22,1,.36,1)] items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 motion-reduce:animate-none">
        <CheckCircle2 size={22} aria-hidden="true" />
      </span>
      <p className="mt-3 text-xs text-[#7C8CA6]">{link.orgLegalName || "Payment link"}</p>
      <h2 className="mt-1 text-base font-semibold text-[#0B1E3F]">Payment received</h2>
      <div className="mt-4 flex items-center justify-between gap-4 rounded-xl border border-[#E5E9F2] bg-[#FBFCFE] px-3.5 py-3 text-[13px]">
        <span className="text-[#7C8CA6]">Amount paid</span>
        <span className="font-semibold tabular-nums text-[#0B1E3F]">
          {formatUSDC(paid?.amountPaid ?? link.amount ?? "0")}
        </span>
      </div>
    </div>
  );
}

function NoticeCard({ title, message }: { title: string; message: string }) {
  return (
    <div className="animate-[payRise_.4s_cubic-bezier(.22,1,.36,1)_both] rounded-xl border border-[#E5E9F2] bg-white px-6 py-10 text-center motion-reduce:animate-none">
      <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-[#F2F5FA] text-[#7C8CA6]">
        <ShieldCheck size={20} aria-hidden="true" />
      </span>
      <p className="mt-3 text-sm font-semibold text-[#0B1E3F]">{title}</p>
      <p className="mt-1 text-xs text-[#7C8CA6]">{message}</p>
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
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [pendingMethod, setPendingMethod] = useState<PayMethod | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [fiatNotice, setFiatNotice] = useState(false);
  const esRef = useRef<EventSource | null>(null);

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
    setPendingMethod(null);
    setStartError(null);
    setFiatNotice(false);
  }

  async function handlePayWithWallet() {
    setStartError(null);
    setFiatNotice(false);
    if (link?.type === "OPEN_AMOUNT" && !openAmount.trim()) {
      setStartError("Enter an amount first.");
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

  const toggleTheme = () => setTheme(isDark ? "light" : "dark");

  // ── loading ─────────────────────────────────────────────────────────

  if (loading) {
    return (
      <PayShell isDark={isDark} onToggleTheme={toggleTheme}>
        <div
          className="rounded-xl border border-[#E5E9F2] bg-white p-5"
          role="status"
          aria-busy="true"
          aria-label="Loading payment link"
        >
          <div className="space-y-2">
            <div className="h-2.5 w-24 animate-pulse rounded bg-[#E5E9F2]" />
            <div className="h-8 w-36 animate-pulse rounded bg-[#E5E9F2]" />
          </div>
          <div className="mt-6 grid grid-cols-2 gap-2.5">
            <div className="h-12 animate-pulse rounded-xl bg-[#E5E9F2]" />
            <div className="h-12 animate-pulse rounded-xl bg-[#E5E9F2]" />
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
  const showWalletStep =
    Boolean(walletSession) &&
    pendingMethod === "wallet" &&
    !isTerminalFailure &&
    session?.status !== "CONFIRMED";

  return (
    <PayShell isDark={isDark} onToggleTheme={toggleTheme} wide={showWalletStep}>
      <div className="overflow-hidden rounded-xl border border-[#E5E9F2] bg-white">
        {/* Header */}
        <div className="px-5 pb-4 pt-5">
          <p className="text-[11px] font-medium text-[#7C8CA6]">
            Pay {link.orgLegalName || "merchant"}
          </p>
          {link.description && (
            <p className="mt-1 text-sm text-[#3E4A6B]">{link.description}</p>
          )}

          {link.type === "FIXED_AMOUNT" ? (
            <p className="mt-3 text-[32px] font-bold leading-none tracking-[-0.03em] text-[#0B1E3F] tabular-nums">
              {formatUSDC(link.amount ?? "0")}
            </p>
          ) : (
            <div className="mt-3 flex items-center gap-2 rounded-xl border border-[#E5E9F2] bg-[#FBFCFE] px-3.5 transition-colors duration-200 focus-within:border-[#2A5CE6]">
              <input
                id="amount"
                aria-label="Amount in USDC"
                type="text"
                inputMode="decimal"
                value={openAmount}
                onChange={(e) => setOpenAmount(e.target.value)}
                disabled={sessionActive}
                placeholder="0.00"
                className="w-full bg-transparent py-2.5 text-2xl font-semibold text-[#0B1E3F] tabular-nums outline-none placeholder:text-[#9AA6BC] disabled:opacity-60"
              />
              <span className="text-xs font-semibold text-[#7C8CA6]">USDC</span>
            </div>
          )}
        </div>

        {/* Checkout */}
        <div className="border-t border-[#EEF2F7] px-5 py-4">
          {startError && (
            <div
              role="alert"
              className="mb-3 animate-[payPanelIn_.2s_ease-out] rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 motion-reduce:animate-none"
            >
              {startError}
            </div>
          )}

          {session?.status === "CONFIRMED" && sessionId && (
            <div className="space-y-3">
              <div className="flex animate-[payPop_.32s_cubic-bezier(.22,1,.36,1)] items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-3 motion-reduce:animate-none">
                <Check size={16} strokeWidth={3} className="text-emerald-600" aria-hidden="true" />
                <span className="text-sm font-semibold text-emerald-700">
                  Payment received
                </span>
              </div>
              <a
                href={`/api/pay/${params.slug}/session/${sessionId}/receipt`}
                className="btn-3d btn-3d--neutral block w-full text-center"
                download
              >
                Download receipt
              </a>
            </div>
          )}

          {session?.status === "SWEEPING" && (
            <div className="flex items-center gap-2.5 rounded-xl border border-[#E5E9F2] bg-[#FBFCFE] px-3.5 py-3">
              <Loader2 size={15} className="animate-spin text-[#2A5CE6]" aria-hidden="true" />
              <span className="text-sm font-medium text-[#0B1E3F]">Confirming payment…</span>
            </div>
          )}

          {session?.status === "FAILED" && (
            <div className="space-y-2.5">
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700"
              >
                {session.failureReason ?? "Payment failed. Please try again."}
              </div>
              <button
                type="button"
                onClick={resetCheckout}
                className="btn-3d btn-3d--neutral w-full active:scale-[0.98]"
              >
                Try again
              </button>
            </div>
          )}

          {session?.status === "WRONG_AMOUNT_REFUNDED" && (
            <div className="space-y-2.5">
              <div
                role="alert"
                className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-700"
              >
                Wrong amount received — refunded.
              </div>
              <button
                type="button"
                onClick={resetCheckout}
                className="btn-3d btn-3d--neutral w-full active:scale-[0.98]"
              >
                Try again
              </button>
            </div>
          )}

          {/* Method picker */}
          {!sessionId && !session && (
            <div
              key="methods"
              className="grid animate-[payPanelIn_.28s_cubic-bezier(.22,1,.36,1)] grid-cols-2 gap-2.5 motion-reduce:animate-none"
            >
              <button
                type="button"
                onClick={handlePayWithWallet}
                disabled={starting !== null}
                className="group flex items-center gap-2.5 rounded-xl border border-[#E5E9F2] bg-white p-3 text-left transition-colors duration-200 hover:border-[#A0AEC0] active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F2F5FA] text-[#3E4A6B] transition-colors duration-200 group-hover:bg-[#F2F4F8] group-hover:text-[#0B1E3F]">
                  {starting === "wallet" ? (
                    <Loader2 size={15} className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Wallet size={15} aria-hidden="true" />
                  )}
                </span>
                <span className="text-xs font-semibold text-[#0B1E3F] sm:text-[13px]">
                  Pay from a wallet
                </span>
              </button>

              <button
                type="button"
                onClick={() => setFiatNotice(true)}
                disabled={starting !== null}
                className="group flex items-center gap-2.5 rounded-xl border border-[#E5E9F2] bg-white p-3 text-left transition-colors duration-200 hover:border-[#A0AEC0] active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F2F5FA] text-[#3E4A6B] transition-colors duration-200 group-hover:bg-[#F2F4F8] group-hover:text-[#0B1E3F]">
                  <Landmark size={15} aria-hidden="true" />
                </span>
                <span className="text-xs font-semibold text-[#0B1E3F] sm:text-[13px]">
                  Pay with fiat
                </span>
              </button>
            </div>
          )}

          {fiatNotice && !sessionId && !session && (
            <div
              key="fiat-coming-soon"
              role="status"
              aria-live="polite"
              className="mt-3 flex animate-[payPanelIn_.28s_cubic-bezier(.22,1,.36,1)] items-start gap-3 rounded-xl border border-[#D7E2FB] bg-[#F4F8FF] px-3.5 py-3 motion-reduce:animate-none"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white text-[#2A5CE6] shadow-sm ring-1 ring-[#D7E2FB]">
                <Sparkles size={15} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[#0B1E3F]">Coming soon</p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-[#5B6B85]">
                  Pay with fiat is on its way. In the meantime, you can pay from a wallet.
                </p>
              </div>
            </div>
          )}

          {/* Wallet step */}
          {showWalletStep && walletSession && (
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

          <p className="sr-only">Payments settle in USDC on {SETTLEMENT_CHAIN_LABEL}.</p>
        </div>
      </div>
    </PayShell>
  );
}
