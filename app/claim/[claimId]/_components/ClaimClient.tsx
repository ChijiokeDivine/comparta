// app/claim/[claimId]/_components/ClaimClient.tsx
//
// Recipient-facing claim flow for CompartaClaim escrows.
//
// Two payout rails, both relayed by Comparta so the recipient never needs
// gas or an existing Comparta account:
//   • Strong link — the private key in the URL fragment signs
//     LinkClaim(claimId, recipient) locally. It never leaves the browser.
//   • Email OTP — prove control of the recipient email with a 6-digit code,
//     then enter a payout wallet. Comparta's attester signs EmailClaim.
//
// In both cases the funds are sent straight to the wallet address the
// recipient enters.

"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { isAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  Wallet,
} from "lucide-react";

import { formatUSDC } from "@/app/invoices/_components/format";
import {
  SETTLEMENT_CHAIN_LABEL,
  SETTLEMENT_EXPLORER_URL,
} from "@/lib/config/clientChains";

/* ---------- types ---------- */

type ClaimPhase =
  | "PENDING"
  | "ACTIVE"
  | "EXPIRED"
  | "CLAIMED"
  | "RECLAIMED"
  | "FAILED";

interface ClaimView {
  claimId: string;
  phase: ClaimPhase;
  amount: string;
  orgName: string;
  createdAt: string;
  expiresAt: string;
  memo: string | null;
  chainId: number;
  contractAddress: string;
  linkKeyAddress: string;
  claimable: boolean;
  allowEmail: boolean;
  claimMethod: "LINK" | "EMAIL" | null;
  claimedByAddress: string | null;
  claimedAt: string | null;
  reclaimedAt: string | null;
}

type Busy = "link" | "otp-send" | "otp-verify" | "email-claim" | null;
type OtpStage = "idle" | "sent" | "verified";

interface Settlement {
  method: "LINK" | "EMAIL";
  recipient: string;
  txHash: string | null;
}

const PRIVATE_KEY_RE = /^0x[0-9a-fA-F]{64}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/* ---------- helpers ---------- */

function shortAddress(addr: string): string {
  if (!addr || addr.length < 12) return addr;
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

function formatExpiry(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function amountNumber(amount: string): string {
  const formatted = formatUSDC(amount);
  return formatted.replace(/\s*USDC$/, "");
}

/* ---------- page ---------- */

export default function ClaimClient({ claimId }: { claimId: string }) {
  const [claim, setClaim] = useState<ClaimView | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Link key from the URL fragment — available only after mount (never SSR).
  const [hashReady, setHashReady] = useState(false);
  const [linkKey, setLinkKey] = useState<string | null>(null);

  const [recipient, setRecipient] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<Busy>(null);

  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [otpStage, setOtpStage] = useState<OtpStage>("idle");
  const [verifyToken, setVerifyToken] = useState<string | null>(null);

  const [settlement, setSettlement] = useState<Settlement | null>(null);

  // Read the fragment locally; it is never placed in a query string or sent
  // anywhere except as a derived signature.
  useEffect(() => {
    const raw = window.location.hash.replace(/^#/, "").trim();
    if (PRIVATE_KEY_RE.test(raw)) {
      try {
        // Validate that it is a usable secp256k1 key before trusting it.
        privateKeyToAccount(raw as `0x${string}`);
        setLinkKey(raw);
      } catch {
        setLinkKey(null);
      }
    }
    setHashReady(true);
  }, []);

  const loadClaim = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!opts?.silent) setLoading(true);
      try {
        const res = await fetch(
          `/api/claims/public/${encodeURIComponent(claimId)}`,
          { cache: "no-store" }
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (!opts?.silent || res.status === 404) {
            setClaim(null);
            setLoadError(
              res.status === 404
                ? "This claim link isn't valid. Check that you copied the full link from your email."
                : (data.error ?? "Could not load this claim.")
            );
          }
          return;
        }
        setClaim(data.claim as ClaimView);
        setLoadError(null);
      } catch {
        if (!opts?.silent) {
          setLoadError(
            "Could not load this claim. Check your connection and try again."
          );
        }
      } finally {
        if (!opts?.silent) setLoading(false);
      }
    },
    [claimId]
  );

  useEffect(() => {
    void loadClaim();
  }, [loadClaim]);

  // A claim that is still confirming on-chain becomes ACTIVE on its own.
  const phase = claim?.phase;
  useEffect(() => {
    if (phase !== "PENDING") return;
    const timer = setInterval(() => {
      void loadClaim({ silent: true });
    }, 4000);
    return () => clearInterval(timer);
  }, [phase, loadClaim]);

  const linkAccountAddress = useMemo(() => {
    if (!linkKey) return null;
    try {
      return privateKeyToAccount(linkKey as `0x${string}`).address;
    } catch {
      return null;
    }
  }, [linkKey]);

  const keyMatches = Boolean(
    claim &&
      linkAccountAddress &&
      linkAccountAddress.toLowerCase() === claim.linkKeyAddress.toLowerCase()
  );
  const hasMismatchedKey = hashReady && Boolean(linkKey) && Boolean(claim) && !keyMatches;

  const isActive = claim?.phase === "ACTIVE";
  const useLink = isActive && keyMatches;
  const useEmail = isActive && !keyMatches && Boolean(claim?.allowEmail);

  /* ---------- actions ---------- */

  async function claimWithLink() {
    if (!claim || !linkKey || !keyMatches) return;
    setError(null);
    setNotice(null);

    const addr = recipient.trim();
    if (!isAddress(addr)) {
      setError("Enter a valid wallet address (0x…).");
      return;
    }

    setBusy("link");
    try {
      const account = privateKeyToAccount(linkKey as `0x${string}`);
      const signature = await account.signTypedData({
        domain: {
          name: "CompartaClaim",
          version: "1",
          chainId: claim.chainId,
          verifyingContract: claim.contractAddress as `0x${string}`,
        },
        types: {
          LinkClaim: [
            { name: "claimId", type: "bytes32" },
            { name: "recipient", type: "address" },
          ],
        },
        primaryType: "LinkClaim",
        message: {
          claimId: claim.claimId as `0x${string}`,
          recipient: addr as `0x${string}`,
        },
      });

      const res = await fetch(
        `/api/claims/public/${encodeURIComponent(claim.claimId)}/claim/link`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ recipient: addr, signature }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error ?? "Could not claim this transfer.");
      }
      setSettlement({
        method: "LINK",
        recipient: addr,
        txHash: data.result?.txHash ?? null,
      });
      void loadClaim({ silent: true });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not claim this transfer."
      );
    } finally {
      setBusy(null);
    }
  }

  async function sendCode() {
    if (!claim) return;
    setError(null);
    setNotice(null);

    const value = email.trim();
    if (!EMAIL_RE.test(value)) {
      setError("Enter the email address this transfer was sent to.");
      return;
    }

    setBusy("otp-send");
    try {
      const res = await fetch(
        `/api/claims/public/${encodeURIComponent(claim.claimId)}/otp`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: value }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error ?? "Could not send the verification code.");
      }
      setOtpStage("sent");
      setCode("");
      setVerifyToken(null);
      setNotice(
        data.delivered === false
          ? "Email delivery isn't configured here — check the server logs for your 6-digit code."
          : `We sent a 6-digit code to ${value}. It expires in 15 minutes.`
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not send the verification code."
      );
    } finally {
      setBusy(null);
    }
  }

  async function verifyCode() {
    if (!claim) return;
    setError(null);
    setNotice(null);

    const trimmed = code.replace(/\s+/g, "");
    if (!/^\d{6}$/.test(trimmed)) {
      setError("Enter the 6-digit code from your email.");
      return;
    }

    setBusy("otp-verify");
    try {
      const res = await fetch(
        `/api/claims/public/${encodeURIComponent(claim.claimId)}/otp/verify`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: email.trim(), code: trimmed }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error ?? "Could not verify that code.");
      }
      setVerifyToken(data.token as string);
      setOtpStage("verified");
      setNotice(
        "Email verified. Enter your payout wallet address and claim your USDC."
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not verify that code.");
    } finally {
      setBusy(null);
    }
  }

  async function claimWithEmail() {
    if (!claim || !verifyToken) return;
    setError(null);
    setNotice(null);

    const addr = recipient.trim();
    if (!isAddress(addr)) {
      setError("Enter a valid wallet address (0x…).");
      return;
    }

    setBusy("email-claim");
    try {
      const res = await fetch(
        `/api/claims/public/${encodeURIComponent(claim.claimId)}/claim/email`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: verifyToken, recipient: addr }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.code === "INVALID_TOKEN") {
          // Verification aged out (15 min) — send the recipient back to the
          // code step to prove the email again.
          setVerifyToken(null);
          setOtpStage("sent");
          setCode("");
        }
        throw new Error(data.error ?? "Could not claim this transfer.");
      }
      setSettlement({
        method: "EMAIL",
        recipient: addr,
        txHash: data.result?.txHash ?? null,
      });
      void loadClaim({ silent: true });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not claim this transfer."
      );
    } finally {
      setBusy(null);
    }
  }

  function resetEmailFlow() {
    setOtpStage("idle");
    setVerifyToken(null);
    setCode("");
    setEmail("");
    setNotice(null);
    setError(null);
  }

  /* ---------- render ---------- */

  return (
    <div className="min-h-screen bg-[#F7F8FB] px-4 py-8 sm:py-12">
      <div className="mx-auto w-full max-w-[480px]">
        <header className="mb-5 flex items-center justify-between px-1">
          <Link href="/" aria-label="Comparta home">
            <Image src="/logo.png" alt="Comparta" height={28} width={100} priority />
          </Link>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E5E9F2] bg-white px-2.5 py-1 text-[11px] font-medium text-[#3E4A6B]">
            <ShieldCheck size={12} className="text-emerald-600" aria-hidden="true" />
            Escrowed on {SETTLEMENT_CHAIN_LABEL}
          </span>
        </header>

        {/* ── loading ─────────────────────────────────────────────────── */}
        {loading && !claim && !loadError && (
          <Card>
            <div className="flex flex-col items-center py-6 text-center">
              <Loader2 size={22} className="animate-spin text-[#2A5CE6]" aria-hidden="true" />
              <p className="mt-3 text-sm font-medium text-[#0B1E3F]">
                Loading your claim…
              </p>
            </div>
          </Card>
        )}

        {/* ── not found / load error ──────────────────────────────────── */}
        {loadError && !claim && (
          <NoticeCard
            tone="error"
            icon={<AlertCircle size={20} aria-hidden="true" />}
            title="We couldn't open this claim"
            message={loadError}
          />
        )}

        {/* ── settled in this session ─────────────────────────────────── */}
        {settlement && claim && (
          <SuccessCard claim={claim} settlement={settlement} />
        )}

        {/* ── claim states (not claimable) ────────────────────────────── */}
        {!settlement && claim && claim.phase === "PENDING" && (
          <NoticeCard
            tone="neutral"
            icon={<Loader2 size={20} className="animate-spin" aria-hidden="true" />}
            title="Confirming your transfer"
            message="The sender's USDC is still being escrowed on-chain. This page updates automatically — no need to refresh."
          />
        )}
        {!settlement && claim && claim.phase === "EXPIRED" && (
          <NoticeCard
            tone="neutral"
            icon={<Clock size={20} aria-hidden="true" />}
            title="This claim has expired"
            message={`It's been more than 7 days since ${claim.orgName} sent this transfer. The USDC can now be returned to the sender, so this link can no longer be claimed.`}
          />
        )}
        {!settlement && claim && claim.phase === "RECLAIMED" && (
          <NoticeCard
            tone="neutral"
            icon={<Clock size={20} aria-hidden="true" />}
            title="Returned to sender"
            message={`This claim expired and the ${formatUSDC(claim.amount)} was returned to ${claim.orgName}.`}
          />
        )}
        {!settlement && claim && claim.phase === "CLAIMED" && (
          <NoticeCard
            tone="success"
            icon={<CheckCircle2 size={20} aria-hidden="true" />}
            title="Already claimed"
            message={
              claim.claimedByAddress
                ? `This claim was already paid out to ${shortAddress(claim.claimedByAddress)}. Nothing more to do here.`
                : "This claim has already been paid out. Nothing more to do here."
            }
          />
        )}
        {!settlement && claim && claim.phase === "FAILED" && (
          <NoticeCard
            tone="error"
            icon={<AlertCircle size={20} aria-hidden="true" />}
            title="This claim isn't available"
            message="The transfer was never funded, so there's nothing to claim. Ask the sender to check their transfers."
          />
        )}

        {/* ── active claim form ───────────────────────────────────────── */}
        {!settlement && claim && isActive && (
          <div className="space-y-4">
            <ClaimSummary claim={claim} />

            {!hashReady ? (
              <Card>
                <div className="flex items-center justify-center gap-2 py-3 text-xs text-[#7C8CA6]">
                  <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                  Preparing your claim…
                </div>
              </Card>
            ) : (
              <>
                {useLink && (
                  <Card>
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-xs font-medium uppercase tracking-wider text-[#7C8CA6]">
                          Payout wallet
                        </p>
                        <p className="mt-0.5 text-sm font-semibold text-[#0B1E3F]">
                          Send the USDC to
                        </p>
                      </div>
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700">
                        <Lock size={11} aria-hidden="true" />
                        Secure link
                      </span>
                    </div>

                    <WalletInput
                      value={recipient}
                      onChange={setRecipient}
                      disabled={busy !== null}
                    />

                    <p className="mt-2 text-[11px] leading-relaxed text-[#7C8CA6]">
                      {SETTLEMENT_CHAIN_LABEL} wallet address. Double-check it —
                      claims are final. Comparta covers the network fee, so you
                      don&apos;t need any gas.
                    </p>

                    {error && <ErrorNote>{error}</ErrorNote>}

                    <PrimaryButton
                      onClick={() => void claimWithLink()}
                      disabled={busy !== null || !recipient.trim()}
                      loading={busy === "link"}
                      loadingLabel="Claiming…"
                    >
                      Claim {amountNumber(claim.amount)} USDC
                      <ArrowRight size={16} className="ml-1.5 inline" aria-hidden="true" />
                    </PrimaryButton>

                    <p className="mt-3 flex items-start gap-1.5 text-[11px] leading-relaxed text-[#7C8CA6]">
                      <ShieldCheck size={13} className="mt-0.5 shrink-0 text-[#7C8CA6]" aria-hidden="true" />
                      Your claim link stays in this browser. It is never sent to
                      Comparta — only a signature authorising this payout.
                    </p>
                  </Card>
                )}

                {useEmail && (
                  <Card>
                    {hasMismatchedKey && (
                      <p className="mb-4 flex items-start gap-2 rounded-xl bg-[#FFF8EC] px-3 py-2.5 text-xs leading-relaxed text-[#8A5A00]">
                        <AlertCircle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                        This link looks incomplete or altered. Verify the email
                        address it was sent to and claim to any wallet below.
                      </p>
                    )}

                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-xs font-medium uppercase tracking-wider text-[#7C8CA6]">
                          Verify your email
                        </p>
                        <p className="mt-0.5 text-sm font-semibold text-[#0B1E3F]">
                          {otpStage === "verified"
                            ? "Email verified"
                            : "Confirm the email this was sent to"}
                        </p>
                      </div>
                      <span
                        className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-[11px] font-semibold ${
                          otpStage === "verified"
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-[#EEF2FF] text-[#2A5CE6]"
                        }`}
                      >
                        {otpStage === "verified" ? (
                          <>
                            <Check size={11} strokeWidth={3} aria-hidden="true" />
                            Verified
                          </>
                        ) : (
                          <>
                            <Mail size={11} aria-hidden="true" />
                            Email
                          </>
                        )}
                      </span>
                    </div>

                    {/* step 1 — email */}
                    {otpStage === "idle" && (
                      <>
                        <label className="mt-4 block">
                          <span className="mb-1.5 block text-[11px] font-medium uppercase tracking-wider text-[#7C8CA6]">
                            Email address
                          </span>
                          <input
                            type="email"
                            inputMode="email"
                            autoComplete="email"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            disabled={busy !== null}
                            placeholder="you@example.com"
                            className="w-full rounded-xl border border-[#E5E9F2] bg-white px-4 py-3 text-sm text-[#0B1E3F] outline-none transition-colors placeholder:text-[#A0AEC0] focus:border-[#2A5CE6] disabled:opacity-60"
                          />
                        </label>
                        <p className="mt-2 text-[11px] leading-relaxed text-[#7C8CA6]">
                          Use the address {claim.orgName} sent this transfer to.
                          We&apos;ll email you a 6-digit code.
                        </p>
                        {notice && <InfoNote>{notice}</InfoNote>}
                        {error && <ErrorNote>{error}</ErrorNote>}
                        <PrimaryButton
                          onClick={() => void sendCode()}
                          disabled={busy !== null || !email.trim()}
                          loading={busy === "otp-send"}
                          loadingLabel="Sending code…"
                        >
                          Email me a code
                        </PrimaryButton>
                      </>
                    )}

                    {/* step 2 — code */}
                    {otpStage === "sent" && (
                      <>
                        <p className="mt-4 text-xs leading-relaxed text-[#3E4A6B]">
                          Enter the 6-digit code we sent to{" "}
                          <span className="font-semibold text-[#0B1E3F]">
                            {email.trim()}
                          </span>
                          .
                        </p>
                        <label className="mt-3 block">
                          <span className="mb-1.5 block text-[11px] font-medium uppercase tracking-wider text-[#7C8CA6]">
                            6-digit code
                          </span>
                          <input
                            type="text"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            maxLength={7}
                            value={code}
                            onChange={(e) =>
                              setCode(e.target.value.replace(/[^\d\s]/g, ""))
                            }
                            disabled={busy !== null}
                            placeholder="123456"
                            className="w-full rounded-xl border border-[#E5E9F2] bg-white px-4 py-3 text-center text-lg font-semibold tracking-[0.35em] text-[#0B1E3F] outline-none transition-colors placeholder:font-normal placeholder:tracking-[0.2em] placeholder:text-[#C4CDDB] focus:border-[#2A5CE6] disabled:opacity-60"
                          />
                        </label>
                        {notice && <InfoNote>{notice}</InfoNote>}
                        {error && <ErrorNote>{error}</ErrorNote>}
                        <PrimaryButton
                          onClick={() => void verifyCode()}
                          disabled={busy !== null || code.replace(/\s+/g, "").length !== 6}
                          loading={busy === "otp-verify"}
                          loadingLabel="Verifying…"
                        >
                          Verify code
                        </PrimaryButton>
                        <div className="mt-3 flex items-center justify-between text-xs">
                          <button
                            type="button"
                            onClick={resetEmailFlow}
                            disabled={busy !== null}
                            className="font-medium text-[#3E4A6B] hover:text-[#0B1E3F] disabled:opacity-50"
                          >
                            Use a different email
                          </button>
                          <button
                            type="button"
                            onClick={() => void sendCode()}
                            disabled={busy !== null}
                            className="font-semibold text-[#2A5CE6] hover:underline disabled:opacity-50"
                          >
                            {busy === "otp-send" ? "Sending…" : "Resend code"}
                          </button>
                        </div>
                      </>
                    )}

                    {/* step 3 — verified, choose wallet and claim */}
                    {otpStage === "verified" && (
                      <>
                        <p className="mt-4 text-xs leading-relaxed text-[#3E4A6B]">
                          Choose any wallet address to receive the USDC. No gas
                          needed — Comparta submits the payout for you.
                        </p>
                        <div className="mt-3">
                          <span className="mb-1.5 block text-[11px] font-medium uppercase tracking-wider text-[#7C8CA6]">
                            Payout wallet address
                          </span>
                          <WalletInput
                            value={recipient}
                            onChange={setRecipient}
                            disabled={busy !== null}
                          />
                        </div>
                        <p className="mt-2 text-[11px] leading-relaxed text-[#7C8CA6]">
                          {SETTLEMENT_CHAIN_LABEL} wallet address. Double-check
                          it — claims are final.
                        </p>
                        {notice && <InfoNote>{notice}</InfoNote>}
                        {error && <ErrorNote>{error}</ErrorNote>}
                        <PrimaryButton
                          onClick={() => void claimWithEmail()}
                          disabled={busy !== null || !recipient.trim()}
                          loading={busy === "email-claim"}
                          loadingLabel="Claiming…"
                        >
                          Claim {amountNumber(claim.amount)} USDC
                          <ArrowRight size={16} className="ml-1.5 inline" aria-hidden="true" />
                        </PrimaryButton>
                        <button
                          type="button"
                          onClick={resetEmailFlow}
                          disabled={busy !== null}
                          className="mt-3 w-full text-center text-xs font-medium text-[#3E4A6B] hover:text-[#0B1E3F] disabled:opacity-50"
                        >
                          Start over
                        </button>
                      </>
                    )}
                  </Card>
                )}

                {hashReady && !useLink && !useEmail && !claim.allowEmail && (
                  <NoticeCard
                    tone="error"
                    icon={<AlertCircle size={20} aria-hidden="true" />}
                    title="Open the full claim link"
                    message="This transfer can only be claimed from the secure link in your email. Open that link directly to choose your wallet."
                  />
                )}
              </>
            )}

            <p className="px-2 text-center text-[11px] leading-relaxed text-[#7C8CA6]">
              Claims are held in escrow for 7 days. If they&apos;re not claimed
              by {formatExpiry(claim.expiresAt)}, the USDC returns to{" "}
              {claim.orgName}.
            </p>
          </div>
        )}

        <footer className="mt-8 flex items-center justify-center gap-1.5 text-[11px] text-[#A0AEC0]">
          <ShieldCheck size={12} aria-hidden="true" />
          Powered by Comparta
        </footer>
      </div>
    </div>
  );
}

/* ---------- pieces ---------- */

function Card({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-[#E5E9F2] bg-white p-5 shadow-[0_1px_2px_rgba(11,30,63,0.04)]">
      {children}
    </div>
  );
}

function ClaimSummary({ claim }: { claim: ClaimView }) {
  return (
    <Card>
      <div className="flex flex-col items-center text-center">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
          USDC waiting for you
        </span>
        <p className="mt-4 text-xs text-[#7C8CA6]">{claim.orgName} sent you</p>
        <div className="mt-1 flex items-baseline justify-center gap-1.5">
          <Image
            src="/usdc.png"
            alt=""
            width={24}
            height={24}
            className="translate-y-0.5 rounded-full"
          />
          <span className="text-3xl font-bold tracking-tight text-[#0B1E3F] tabular-nums">
            {amountNumber(claim.amount)}
          </span>
          <span className="text-sm font-semibold text-[#7C8CA6]">USDC</span>
        </div>
      </div>

      <div className="mt-5 space-y-2.5 border-t border-[#F2F4F8] pt-4 text-sm">
        <div className="flex items-start justify-between gap-4">
          <span className="shrink-0 text-xs font-medium uppercase tracking-wider text-[#7C8CA6]">
            From
          </span>
          <span className="min-w-0 break-words text-right text-sm font-semibold text-[#0B1E3F]">
            {claim.orgName}
          </span>
        </div>
        <div className="flex items-start justify-between gap-4">
          <span className="shrink-0 text-xs font-medium uppercase tracking-wider text-[#7C8CA6]">
            Expires
          </span>
          <span className="min-w-0 text-right text-sm font-semibold text-[#0B1E3F]">
            {formatExpiry(claim.expiresAt)}
          </span>
        </div>
        {claim.memo && (
          <div className="flex items-start justify-between gap-4">
            <span className="shrink-0 text-xs font-medium uppercase tracking-wider text-[#7C8CA6]">
              Note
            </span>
            <span className="min-w-0 break-words text-right text-sm font-semibold text-[#0B1E3F]">
              {claim.memo}
            </span>
          </div>
        )}
      </div>
    </Card>
  );
}

function WalletInput({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  const valid = value.trim() !== "" && isAddress(value.trim());
  return (
    <div className="relative mt-2.5">
      <Wallet
        size={15}
        className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#7C8CA6]"
        aria-hidden="true"
      />
      <input
        type="text"
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="none"
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/[^\w0-9xX]/g, ""))}
        disabled={disabled}
        placeholder="0x… your wallet address"
        aria-label="Payout wallet address"
        className="w-full rounded-xl border border-[#E5E9F2] bg-white py-3 pl-10 pr-10 font-mono text-sm text-[#0B1E3F] outline-none transition-colors placeholder:font-sans placeholder:text-[#A0AEC0] focus:border-[#2A5CE6] disabled:opacity-60"
      />
      {valid && (
        <Check
          size={16}
          strokeWidth={3}
          className="absolute right-3.5 top-1/2 -translate-y-1/2 text-emerald-600"
          aria-hidden="true"
        />
      )}
    </div>
  );
}

function PrimaryButton({
  children,
  onClick,
  disabled,
  loading,
  loadingLabel,
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  loading?: boolean;
  loadingLabel?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="mt-4 inline-flex w-full items-center justify-center rounded-xl bg-[#2A5CE6] px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#2450d1] active:bg-[#1E46BE] disabled:cursor-not-allowed disabled:opacity-50"
    >
      {loading ? (
        <>
          <Loader2 size={15} className="mr-1.5 animate-spin" aria-hidden="true" />
          {loadingLabel ?? "Working…"}
        </>
      ) : (
        children
      )}
    </button>
  );
}

function ErrorNote({ children }: { children: React.ReactNode }) {
  return (
    <p
      role="alert"
      className="mt-3 flex items-start gap-2 rounded-xl border border-red-100 bg-red-50 px-3.5 py-2.5 text-xs font-medium leading-relaxed text-red-700"
    >
      <AlertCircle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

function InfoNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-3 flex items-start gap-2 rounded-xl bg-[#F2F7FF] px-3.5 py-2.5 text-xs leading-relaxed text-[#3E4A6B]">
      <Mail size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

function NoticeCard({
  tone,
  icon,
  title,
  message,
}: {
  tone: "error" | "neutral" | "success";
  icon: React.ReactNode;
  title: string;
  message: string;
}) {
  const iconTone =
    tone === "error"
      ? "bg-red-50 text-red-600"
      : tone === "success"
        ? "bg-emerald-50 text-emerald-600"
        : "bg-[#F2F5FA] text-[#7C8CA6]";
  return (
    <Card>
      <div className="flex flex-col items-center py-4 text-center">
        <span
          className={`flex h-11 w-11 items-center justify-center rounded-xl ${iconTone}`}
        >
          {icon}
        </span>
        <h2 className="mt-3 text-base font-semibold text-[#0B1E3F]">{title}</h2>
        <p className="mt-1 max-w-[320px] text-xs leading-relaxed text-[#7C8CA6]">
          {message}
        </p>
      </div>
    </Card>
  );
}

function SuccessCard({
  claim,
  settlement,
}: {
  claim: ClaimView;
  settlement: Settlement;
}) {
  const explorerUrl = settlement.txHash
    ? `${SETTLEMENT_EXPLORER_URL}/tx/${settlement.txHash}`
    : null;
  return (
    <Card>
      <div className="flex flex-col items-center py-4 text-center">
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 text-emerald-500">
          <CheckCircle2 size={30} strokeWidth={2.2} aria-hidden="true" />
        </span>
        <h2 className="mt-4 text-xl font-semibold text-[#0B1E3F]">
          {formatUSDC(claim.amount)} is on its way
        </h2>
        <p className="mt-1 max-w-[300px] text-sm leading-relaxed text-[#7C8CA6]">
          Sent to{" "}
          <span className="font-mono text-xs font-medium text-[#3E4A6B]">
            {shortAddress(settlement.recipient)}
          </span>{" "}
          on {SETTLEMENT_CHAIN_LABEL}. It should show up in that wallet in a few
          seconds.
        </p>

        <div className="mt-5 w-full space-y-2.5 rounded-xl border border-[#E5E9F2] bg-[#FBFCFE] px-3.5 py-3 text-sm">
          <div className="flex items-center justify-between gap-4">
            <span className="text-xs text-[#7C8CA6]">From</span>
            <span className="font-semibold text-[#0B1E3F]">{claim.orgName}</span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-xs text-[#7C8CA6]">Method</span>
            <span className="font-semibold text-[#0B1E3F]">
              {settlement.method === "LINK" ? "Secure link" : "Verified email"}
            </span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-xs text-[#7C8CA6]">Status</span>
            <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
              <Check size={13} strokeWidth={3} aria-hidden="true" />
              Claimed
            </span>
          </div>
        </div>

        {explorerUrl && (
          <a
            href={explorerUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-[#2A5CE6] hover:underline"
          >
            View transaction
            <ExternalLink size={12} aria-hidden="true" />
          </a>
        )}
      </div>
    </Card>
  );
}
