"use client";

// app/components/BankOnrampPanel.tsx
//
// Naira → USDC inside the Add funds modal. The user enters a naira amount,
// pays the Paj virtual account shown, and USDC lands in the org wallet.
// Chain support is driven by lib/config/pajChains.ts (Arc only today).

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import { useRouter } from "next/navigation";
import {
  Check,
  ChevronDown,
  Copy,
  Landmark,
  Loader2,
} from "lucide-react";
import PajKycPanel from "@/app/components/PajKycPanel";
import { formatNaira, PAJ_CHAINS, PAJ_NGN_BANK_NAME } from "@/lib/config/pajChains";
import {
  PAJ_ONRAMP_MAX_PER_ORDER_NGN,
  PAJ_ONRAMP_VERIFY_ABOVE_NGN,
  type PajOnrampLimits,
} from "@/lib/config/pajLimits";
import type { PajKycView } from "@/lib/paj/kycTypes";

interface Availability {
  available: boolean;
  reason: string | null;
  currency: string;
  chain: { id: string; label: string; tokenSymbol: string } | null;
  chains: Array<{ id: string; label: string; enabled: boolean }>;
  limits?: PajOnrampLimits;
}

interface Order {
  id: string;
  status: "INIT" | "PROCESSING" | "COMPLETED" | "ERROR";
  chain: string;
  currency: string;
  tokenAmount: string | null;
  fiatAmount: string | null;
  bankName: string | null;
  accountNumber: string | null;
  accountName: string | null;
  failureReason: string | null;
  createdAt: string;
}

const QUICK_AMOUNTS = [5000, 10000, 20000, 50000];
const CHAIN_MENU_ID = "bank-deposit-chain-menu";

const CHAIN_LOGOS: Record<string, string> = {
  ARC: "/chain-logos/arc.svg",
  ETHEREUM: "/chain-logos/ethereum.png",
  BASE: "/chain-logos/base.png",
  MONAD: "/chain-logos/monad.png",
};

function sanitizeAmount(value: string): string {
  return value.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1");
}

function StatusLine({ status }: { status: Order["status"] }) {
  if (status === "COMPLETED") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
        <Check size={13} strokeWidth={3} /> Complete
      </span>
    );
  }
  if (status === "ERROR") {
    return (
      <span className="text-xs font-semibold text-red-600">Failed</span>
    );
  }
  if (status === "PROCESSING") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2A5CE6]">
        <Loader2 size={13} className="animate-spin" /> Confirming
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700">
      <span className="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse" />
      Waiting
    </span>
  );
}

function CopyField({
  label,
  value,
  copyValue,
  copied,
  onCopy,
}: {
  label: string;
  value: string;
  copyValue: string;
  copied: boolean;
  onCopy: () => void;
}) {
  return (
    <div className="rounded-xl border border-[#E5E9F2] bg-white px-4 py-3">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-[#7C8CA6]">
        {label}
      </p>
      <div className="mt-1 flex items-center justify-between gap-3">
        <p className="text-base font-semibold text-[#0B1E3F] tabular-nums">
          {value}
        </p>
        <button
          type="button"
          onClick={onCopy}
          aria-label={`Copy ${label.toLowerCase()}`}
          className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition-colors ${
            copied
              ? "border-emerald-200 bg-emerald-50 text-emerald-600"
              : "border-[#E5E9F2] bg-white text-[#3E4A6B] hover:border-[#0B1E3F] hover:text-[#0B1E3F]"
          }`}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
        </button>
      </div>
      <span className="sr-only">{copyValue}</span>
    </div>
  );
}

export default function BankOnrampPanel({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [rate, setRate] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [amount, setAmount] = useState("");
  const [chainId, setChainId] = useState("ARC");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const refreshed = useRef(false);

  const [verification, setVerification] = useState<PajKycView | null>(null);
  const [showKyc, setShowKyc] = useState(false);

  const [chainMenuOpen, setChainMenuOpen] = useState(false);
  const [activeChainIndex, setActiveChainIndex] = useState(0);
  const [chainMenuPosition, setChainMenuPosition] = useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);
  const chainMenuRef = useRef<HTMLDivElement>(null);
  const chainMenuListRef = useRef<HTMLDivElement>(null);
  const chainButtonRef = useRef<HTMLButtonElement>(null);
  const chainOptionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/paj/kyc", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) return null;
        const data = await res.json();
        return (data?.verification ?? null) as PajKycView | null;
      })
      .then((next) => {
        if (!cancelled && next) setVerification(next);
      })
      .catch(() => {
        // Status is re-checked by the server on submit.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [availabilityRes, ratesRes] = await Promise.all([
          fetch("/api/paj/availability"),
          fetch("/api/paj/rates"),
        ]);
        const availabilityData = await availabilityRes.json();
        const ratesData = await ratesRes.json();

        if (cancelled) return;
        if (!availabilityRes.ok) {
          setLoadError(availabilityData.error ?? "Bank transfers are unavailable.");
          return;
        }
        setAvailability(availabilityData);
        if (availabilityData.chain?.id) setChainId(availabilityData.chain.id);
        if (ratesRes.ok) setRate(ratesData.onRampRate);
        else if (availabilityData.available) {
          setLoadError(ratesData.error ?? "Couldn't load today's rate.");
        }
      } catch {
        if (!cancelled) setLoadError("Couldn't load bank transfers.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Poll an open order until Paj reports a terminal state.
  const activeOrderId = order?.id ?? null;
  const activeOrderStatus = order?.status ?? null;

  useEffect(() => {
    if (
      !activeOrderId ||
      activeOrderStatus === "COMPLETED" ||
      activeOrderStatus === "ERROR"
    ) {
      return;
    }
    let cancelled = false;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/paj/orders/${activeOrderId}?sync=1`, {
          cache: "no-store",
        });
        const data = await res.json();
        if (!cancelled && res.ok && data.order) setOrder(data.order);
      } catch {
        // Transient - the next tick retries.
      }
    }, 6000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [activeOrderId, activeOrderStatus]);

  useEffect(() => {
    if (order?.status === "COMPLETED" && !refreshed.current) {
      refreshed.current = true;
      router.refresh();
    }
  }, [order?.status, router]);

  // Chain dropdown: close on outside click and handle Escape before the
  // parent deposit modal's Escape listener can close the whole sheet.
  useEffect(() => {
    if (!chainMenuOpen) return;

    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (
        !chainMenuRef.current?.contains(target) &&
        !chainMenuListRef.current?.contains(target)
      ) {
        setChainMenuOpen(false);
      }
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setChainMenuOpen(false);
      chainButtonRef.current?.focus();
    }

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [chainMenuOpen]);

  const fiat = Number(amount);
  const receive = useMemo(() => {
    if (!rate || !Number.isFinite(fiat) || fiat <= 0) return null;
    return fiat / rate;
  }, [fiat, rate]);

  const maxPerOrderNgn = availability?.limits?.maxPerOrderNgn ?? PAJ_ONRAMP_MAX_PER_ORDER_NGN;
  const verifyAboveNgn = availability?.limits?.verifyAboveNgn ?? PAJ_ONRAMP_VERIFY_ABOVE_NGN;
  const hasCustomLimit = availability?.limits?.customLimit ?? false;

  const isVerified = verification?.status === "VERIFIED";
  const exceedsVerifyThreshold =
    Number.isFinite(fiat) && fiat > verifyAboveNgn;

  function handleKycVerified() {
    setVerification((prev) => {
      if (!prev) {
        return {
          status: "VERIFIED",
          tier: null,
          verifiedAt: new Date().toISOString(),
          declineCode: null,
          maskedPhone: null,
          sessionExpiresAt: null,
          sessionActive: false,
        };
      }
      return { ...prev, status: "VERIFIED" };
    });
    setShowKyc(false);
    setError(null);
  }

  const enabledChains = availability?.chains.filter((chain) => chain.enabled) ?? [];
  const enabledChainCount = enabledChains.length;
  const selectedChainLabel =
    enabledChains.find((chain) => chain.id === chainId)?.label ??
    availability?.chains.find((chain) => chain.id === chainId)?.label ??
    availability?.chain?.label ??
    chainId;
  const selectedTokenSymbol =
    PAJ_CHAINS.find((chain) => chain.id === chainId)?.tokenSymbol ??
    availability?.chain?.tokenSymbol ??
    "USDC";

  // The dropdown renders in a portal so the modal's overflow-hidden shell
  // can't clip it. Anchor it to the trigger and flip above when needed.
  useEffect(() => {
    if (!chainMenuOpen) return;
    const button = chainButtonRef.current;
    if (!button) return;

    function updatePosition() {
      const rect = button!.getBoundingClientRect();
      const width = Math.min(
        Math.max(rect.width, 220),
        window.innerWidth - 24
      );
      const menuHeight = Math.min(enabledChainCount * 44 + 12, 280);
      const spaceBelow = window.innerHeight - rect.bottom;
      const spaceAbove = rect.top;
      const openUp =
        spaceBelow < menuHeight + 16 && spaceAbove > spaceBelow;
      const top = openUp
        ? Math.max(12, rect.top - menuHeight - 8)
        : Math.min(
            window.innerHeight - menuHeight - 12,
            rect.bottom + 8
          );
      const left = Math.min(
        Math.max(12, rect.right - width),
        window.innerWidth - width - 12
      );
      setChainMenuPosition({ top, left, width });
    }

    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [chainMenuOpen, enabledChainCount]);

  // Keep keyboard focus on the active option while the menu is open.
  useEffect(() => {
    if (!chainMenuOpen || !chainMenuPosition) return;
    const option = chainOptionRefs.current[activeChainIndex];
    option?.focus({ preventScroll: true });
  }, [chainMenuOpen, chainMenuPosition, activeChainIndex]);

  function openChainMenu() {
    const selectedIndex = enabledChains.findIndex(
      (chain) => chain.id === chainId
    );
    setActiveChainIndex(Math.max(0, selectedIndex));
    setChainMenuOpen(true);
  }

  function selectChain(id: string) {
    setChainId(id);
    setChainMenuOpen(false);
    requestAnimationFrame(() => chainButtonRef.current?.focus());
  }

  function onChainMenuKeyDown(e: React.KeyboardEvent) {
    if (enabledChainCount === 0) return;
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        setActiveChainIndex((index) => (index + 1) % enabledChainCount);
        break;
      case "ArrowUp":
        e.preventDefault();
        setActiveChainIndex(
          (index) => (index - 1 + enabledChainCount) % enabledChainCount
        );
        break;
      case "Home":
        e.preventDefault();
        setActiveChainIndex(0);
        break;
      case "End":
        e.preventDefault();
        setActiveChainIndex(enabledChainCount - 1);
        break;
      case "Enter":
      case " ": {
        e.preventDefault();
        const chain = enabledChains[activeChainIndex];
        if (chain) selectChain(chain.id);
        break;
      }
      case "Escape":
        e.preventDefault();
        e.stopPropagation();
        setChainMenuOpen(false);
        chainButtonRef.current?.focus();
        break;
      case "Tab":
        setChainMenuOpen(false);
        break;
    }
  }

  async function handleCopy(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      setTimeout(() => setCopied(null), 1600);
    } catch {
      // Clipboard access denied - the value is still visible.
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!Number.isFinite(fiat) || fiat <= 0) {
      setError("Enter an amount to continue.");
      return;
    }
    if (exceedsVerifyThreshold && !isVerified) {
      setShowKyc(true);
      setError(
        `Verify your identity to deposit more than ${formatNaira(verifyAboveNgn)}.`
      );
      return;
    }
    setCreating(true);
    try {
      const res = await fetch("/api/paj/onramp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fiatAmount: fiat, chain: chainId }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.code === "KYC_REQUIRED") {
          // Paj can require a verified customer for any onramp order; let
          // the user verify inline without leaving the deposit flow.
          setShowKyc(true);
          setError(
            data.error ?? "Verify your identity before making a bank-transfer deposit."
          );
          return;
        }
        setError(data.error ?? "Couldn't start that deposit.");
        return;
      }
      setOrder(data.order);
    } catch {
      setError("Couldn't start that deposit.");
    } finally {
      setCreating(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-12 text-sm text-[#7C8CA6]">
        <Loader2 size={16} className="animate-spin" /> Loading bank transfer…
      </div>
    );
  }

  if (loadError || !availability?.available) {
    return (
      <div className="rounded-xl border border-[#E5E9F2] bg-[#FAF9F6] px-4 py-5 text-center">
        <div className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-white text-[#7C8CA6]">
          <Landmark size={18} />
        </div>
        <p className="text-sm font-medium text-[#0B1E3F]">
          {loadError ?? availability?.reason ?? "Bank transfers are unavailable."}
        </p>
      </div>
    );
  }

  if (order) {
    const done = order.status === "COMPLETED";
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <p className="text-sm font-semibold text-[#0B1E3F]">
            {done ? "Deposit complete" : "Pay from your bank app"}
          </p>
          <StatusLine status={order.status} />
        </div>

        <div className="rounded-xl border border-[#E5E9F2] p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-3 pb-1">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#FAFBFD] text-[#2A5CE6]">
                <Landmark size={15} />
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-[#0B1E3F]">
                  {order.bankName || PAJ_NGN_BANK_NAME}
                </p>
                <p className="truncate text-[11px] text-[#7C8CA6]">
                  {order.accountName}
                </p>
              </div>
            </div>
            <Image
              src="/usdc.png"
              alt="USDC"
              width={22}
              height={22}
              className="shrink-0 rounded-full"
            />
          </div>

          <CopyField
            label="Account number"
            value={order.accountNumber ?? "—"}
            copyValue={order.accountNumber ?? ""}
            copied={copied === "account"}
            onCopy={() => handleCopy("account", order.accountNumber ?? "")}
          />
          <CopyField
            label="Amount"
            value={formatNaira(order.fiatAmount)}
            copyValue={order.fiatAmount ?? ""}
            copied={copied === "amount"}
            onCopy={() => handleCopy("amount", order.fiatAmount ?? "")}
          />
        </div>

        {done ? (
          <div className="rounded-xl border border-emerald-100 bg-emerald-50 px-4 py-3.5">
            <p className="text-sm font-semibold text-emerald-800">
              {order.tokenAmount ?? "—"} USDC added to your wallet
            </p>
            <p className="mt-0.5 text-[11px] text-emerald-700">
              Settled on {order.chain}.
            </p>
          </div>
        ) : order.status === "ERROR" ? (
          <div className="rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700">
            {order.failureReason ?? "This deposit couldn't be completed."}
          </div>
        ) : (
          <p className="rounded-xl bg-[#FAF9F6] px-4 py-3 text-[11px] leading-relaxed text-[#3E4A6B]">
            Send exactly {formatNaira(order.fiatAmount)}. We detect the transfer
            automatically and deliver USDC on {order.chain}.
          </p>
        )}

        <div className="flex gap-2.5">
          <button
            type="button"
            onClick={() => {
              setOrder(null);
              setAmount("");
              setError(null);
            }}
            className="flex-1 rounded-[12px] border border-[#E5E9F2] bg-white px-4 py-3 text-sm font-semibold text-[#0B1E3F] hover:bg-[#F7F8FB] transition-colors"
          >
            {done ? "New deposit" : "Start over"}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="btn-3d flex-1"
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
            Done
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleCreate} className="space-y-4">
      <div>
        <label
          htmlFor="bank-deposit-amount"
          className="block text-sm font-semibold text-[#0B1E3F]"
        >
          Amount (NGN)
        </label>
        <div className="relative mt-2">
          <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-sm text-[#7C8CA6]">
            ₦
          </span>
          <input
            id="bank-deposit-amount"
            type="text"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(sanitizeAmount(e.target.value))}
            placeholder="0.00"
            autoComplete="off"
            className="w-full rounded-xl border border-[#E5E9F2] py-3.5 pl-8 pr-4 text-base font-semibold text-[#0B1E3F] focus:border-[#2A5CE6] focus:outline-none"
          />
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {QUICK_AMOUNTS.map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setAmount(String(value))}
              className="rounded-full border border-[#E5E9F2] bg-white px-3 py-1 text-[11px] font-semibold text-[#3E4A6B] hover:border-[#2A5CE6] hover:text-[#2A5CE6] transition-colors"
            >
              {formatNaira(value)}
            </button>
          ))}
        </div>
        {hasCustomLimit && (
          <p className="mt-2 text-[11px] leading-relaxed text-[#7C8CA6]">
            Your Paj Cash limit is {formatNaira(maxPerOrderNgn)} per deposit.
            {maxPerOrderNgn > verifyAboveNgn
              ? ` Identity verification is required above ${formatNaira(verifyAboveNgn)}.`
              : ""}
          </p>
        )}
      </div>

      {!isVerified && exceedsVerifyThreshold && !showKyc && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-100 bg-amber-50 px-3.5 py-2.5">
          <p className="text-xs leading-relaxed text-amber-800">
            Deposits above {formatNaira(verifyAboveNgn)} need a quick identity
            check.
          </p>
          <button
            type="button"
            onClick={() => setShowKyc(true)}
            className="shrink-0 rounded-full bg-white px-3 py-1.5 text-[11px] font-semibold text-amber-900 shadow-sm hover:bg-amber-100"
          >
            Verify
          </button>
        </div>
      )}

      {showKyc && !isVerified && (
        <div className="rounded-xl border border-[#E5E9F2] bg-white p-4">
          <p className="mb-3 text-xs font-semibold text-[#0B1E3F]">
            Verify your identity to continue
          </p>
          <PajKycPanel embedded onVerified={handleKycVerified} />
        </div>
      )}

      <div className="flex items-center justify-between rounded-xl border border-[#E5E9F2] px-4 py-3">
        <div className="flex items-center gap-2.5">
          <Image
            src={CHAIN_LOGOS[chainId] ?? "/chain-logos/arc.svg"}
            alt=""
            width={18}
            height={18}
            unoptimized
            className="h-[18px] w-[18px] object-contain"
          />
          <span className="text-sm text-[#0B1E3F]">
            Deliver on {selectedChainLabel}
          </span>
        </div>
        {enabledChains.length > 1 ? (
          <div ref={chainMenuRef}>
            <button
              ref={chainButtonRef}
              type="button"
              onClick={() => {
                if (chainMenuOpen) {
                  setChainMenuOpen(false);
                } else {
                  openChainMenu();
                }
              }}
              onKeyDown={(e) => {
                if (
                  !chainMenuOpen &&
                  (e.key === "ArrowDown" || e.key === "ArrowUp")
                ) {
                  e.preventDefault();
                  openChainMenu();
                }
              }}
              aria-haspopup="listbox"
              aria-expanded={chainMenuOpen}
              aria-controls={CHAIN_MENU_ID}
              aria-label={`Delivery chain: ${selectedChainLabel}`}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#E5E9F2] bg-white py-1.5 pl-2.5 pr-2 text-[11px] font-semibold text-[#0B1E3F] transition-colors hover:border-[#2A5CE6] hover:text-[#2A5CE6] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2A5CE6]"
            >
              <Image
                src={CHAIN_LOGOS[chainId] ?? "/chain-logos/arc.svg"}
                alt=""
                width={14}
                height={14}
                unoptimized
                className="h-3.5 w-3.5 object-contain"
              />
              <span>{selectedChainLabel}</span>
              <ChevronDown
                aria-hidden="true"
                size={13}
                className={`text-[#7C8CA6] transition-transform duration-150 ${
                  chainMenuOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            {chainMenuOpen &&
              chainMenuPosition &&
              createPortal(
                <div
                  ref={chainMenuListRef}
                  id={CHAIN_MENU_ID}
                  role="listbox"
                  aria-label="Delivery chain"
                  className="fixed z-[10000] rounded-xl border border-[#E5E9F2] bg-white p-1.5 shadow-[0_18px_50px_-12px_rgba(11,30,63,0.3)]"
                  style={{
                    top: chainMenuPosition.top,
                    left: chainMenuPosition.left,
                    width: chainMenuPosition.width,
                  }}
                  onKeyDown={onChainMenuKeyDown}
                >
                  {enabledChains.map((chain, index) => {
                    const selected = chain.id === chainId;
                    const active = index === activeChainIndex;
                    const tokenSymbol =
                      PAJ_CHAINS.find((c) => c.id === chain.id)?.tokenSymbol ??
                      "USDC";
                    return (
                      <button
                        key={chain.id}
                        ref={(node) => {
                          chainOptionRefs.current[index] = node;
                        }}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        tabIndex={active ? 0 : -1}
                        onMouseEnter={() => setActiveChainIndex(index)}
                        onClick={() => selectChain(chain.id)}
                        className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-semibold transition-colors focus-visible:outline-none ${
                          active ? "bg-[#F2F4F8]" : ""
                        } ${
                          selected ? "text-[#2A5CE6]" : "text-[#0B1E3F]"
                        }`}
                      >
                        <Image
                          src={
                            CHAIN_LOGOS[chain.id] ?? "/chain-logos/arc.svg"
                          }
                          alt=""
                          width={16}
                          height={16}
                          unoptimized
                          className="h-4 w-4 shrink-0 object-contain"
                        />
                        <span className="flex-1 truncate">
                          {chain.label}
                        </span>
                        <span className="text-[10px] font-medium uppercase tracking-wider text-[#7C8CA6]">
                          {tokenSymbol}
                        </span>
                        {selected && (
                          <Check
                            aria-hidden="true"
                            size={14}
                            strokeWidth={2.5}
                            className="shrink-0 text-[#2A5CE6]"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>,
                document.body
              )}
          </div>
        ) : (
          <span className="rounded-full bg-[#F2F4F8] px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#7C8CA6]">
            {selectedTokenSymbol}
          </span>
        )}
      </div>

      <div className="rounded-xl border border-[#E5EEFF] bg-[#F7FAFF] p-4">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-xs text-[#3E4A6B]">You receive</span>
          <span className="inline-flex items-center gap-1.5 text-base font-semibold text-[#0B1E3F] tabular-nums">
            <Image
              src="/usdc.png"
              alt="USDC"
              width={15}
              height={15}
              className="rounded-full"
            />
            {receive !== null ? receive.toFixed(2) : "0.00"} USDC
          </span>
        </div>
        {rate !== null && (
          <p className="mt-1 text-[11px] text-[#7C8CA6]">
            Rate: 1 USDC ≈ {formatNaira(rate)}
          </p>
        )}
      </div>

      {error && (
        <p className="rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={creating || !(fiat > 0)}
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
        {creating ? "Starting…" : "Continue"}
      </button>
    </form>
  );
}
