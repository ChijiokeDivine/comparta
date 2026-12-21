"use client";

// app/components/DepositModal.tsx
//
// The single "Add funds" surface. Three ways in:
//   • Crypto   — transfer USDC to the org's Arc address (QR + copy).
//   • Bridge   — pay with USDC on Base or another supported chain and let
//                CCTP v2 mint native USDC straight to the org's Arc address.
//   • Bank     — pay naira from a Nigerian bank; Paj delivers USDC on Arc.
// The bank tab is rendered by BankOnrampPanel and hides itself when Paj
// isn't configured or the wallet chain isn't supported.

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import { X, Copy, Check } from "lucide-react";
import QRCodeStyling from "qr-code-styling";
import {
  DEPOSIT_CHAINS,
  IS_MAINNET,
  SETTLEMENT_CHAIN,
  SETTLEMENT_CHAIN_LABEL,
} from "@/lib/config/clientChains";
import BankOnrampPanel from "@/app/components/BankOnrampPanel";
import { chainLogo } from "@/lib/config/chainLogos";

// The bridge panel pulls in App Kit + the viem adapter, so load it only when
// the "Bridge" tab is opened. Everything else in this modal stays lightweight.
const BridgeDepositPanel = dynamic(
  () => import("@/app/components/BridgeDepositPanel"),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-64 items-center justify-center text-[#7C8CA6]">
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-[#E5E9F2] border-t-[#2A5CE6]" />
      </div>
    ),
  }
);

// The wallet's address is the same across every one of these chains (see
// lib/circle/unifiedBalance.ts's module docstring) - only the label
// changes. The settlement chain (Arc on mainnet, Arc Testnet locally) stays
// first/default since it's the only one that settles instantly with no
// extra step. Funds received on another chain stay in that chain's plain
// balance until explicitly deposited into Unified Balance from Wallet → Fund
// Unified Balance; there is no automatic sweep.
// The list itself is network-aware — see lib/config/clientChains.ts.

// Hydration-safe "are we on the client yet?" flag. React renders the portal
// as null on the server, then this flips to true after hydration.
const emptySubscribe = () => () => {};

type DepositTab = "crypto" | "bridge" | "bank";

interface DepositModalProps {
  open: boolean;
  onClose: () => void;
  address: string;
  chain?: string;
}

export default function DepositModal({
  open,
  onClose,
  address,
  chain = SETTLEMENT_CHAIN,
}: DepositModalProps) {
  const qrRef = useRef<HTMLDivElement | null>(null);
  const qrInstance = useRef<QRCodeStyling | null>(null);
  const [copied, setCopied] = useState(false);
  const [tab, setTab] = useState<DepositTab>("crypto");
  const [bridgeBusy, setBridgeBusy] = useState(false);

  const mounted = useSyncExternalStore(emptySubscribe, () => true, () => false);

  const selectedChain = chain;
  const isSettlementChain = selectedChain === SETTLEMENT_CHAIN;

  // Reset to the crypto tab when closing so the next open starts on the
  // familiar address/QR view. While a bridge is running, closing is blocked:
  // the wallet has already been asked to sign, and losing the progress view
  // would be more confusing than making the user wait it out.
  const handleClose = useCallback(() => {
    if (bridgeBusy) return;
    setTab("crypto");
    onClose();
  }, [onClose, bridgeBusy]);

  useEffect(() => {
    if (!open) return;

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") handleClose();
    };
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";

    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, handleClose]);

  useEffect(() => {
    if (!open || !mounted || tab !== "crypto" || !qrRef.current || !address) {
      return;
    }

    // The deposit chain's logo sits at the centre of the QR so the payer can
    // confirm the network at a glance. Falls back to the Comparta mark if a
    // chain has no artwork yet.
    const logo = chainLogo(selectedChain)?.src ?? "/small-logo.webp";

    if (!qrInstance.current) {
      qrInstance.current = new QRCodeStyling({
        width: 260,
        height: 260,
        data: address,
        margin: 0,
        qrOptions: {
          typeNumber: 0,
          mode: "Byte",
          errorCorrectionLevel: "Q",
        },
        imageOptions: {
          hideBackgroundDots: true,
          imageSize: 0.28,
          margin: 8,
          crossOrigin: "anonymous",
        },
        dotsOptions: {
          color: "#0B1E3F",
          type: "rounded",
        },
        backgroundOptions: {
          color: "#FFFFFF",
        },
        cornersSquareOptions: {
          color: "#0B1E3F",
          type: "extra-rounded",
        },
        cornersDotOptions: {
          color: "#2A5CE6",
          type: "dot",
        },
        image: logo,
      });
    } else {
      qrInstance.current.update({ data: address, image: logo });
    }

    qrRef.current.innerHTML = "";
    qrInstance.current.append(qrRef.current);
  }, [open, mounted, address, tab, selectedChain]);

  if (!open || !mounted) return null;

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // no-op
    }
  }

  const displayChain =
    DEPOSIT_CHAINS.find((c) => c.value === selectedChain)?.label ??
    selectedChain;

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-end justify-center sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="deposit-title"
    >
      <button
        aria-label="Close deposit modal"
        onClick={handleClose}
        className="absolute inset-0 bg-[#0B1E3F]/50 backdrop-blur-[2px] animate-[fadeIn_.15s_ease]"
        tabIndex={-1}
      />

      <div className="relative flex max-h-[92dvh] w-full max-w-[760px] flex-col overflow-hidden rounded-t-2xl bg-white shadow-[0_24px_80px_-20px_rgba(11,30,63,0.35)] max-sm:animate-[sheetUp_.22s_cubic-bezier(0.22,1,0.36,1)] sm:max-h-[92vh] sm:rounded-2xl sm:animate-[popIn_.18s_ease]">
        <div
          aria-hidden="true"
          className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-[#E5E9F2] sm:hidden"
        />

        <div className="flex shrink-0 items-start justify-between gap-3 px-5 pt-4 pb-2 sm:gap-4 sm:px-6 sm:pt-6">
          <div className="min-w-0">
            <h2
              id="deposit-title"
              className="text-xl font-semibold text-[#0B1E3F]"
            >
              Add funds
            </h2>
            <p className="mt-1 text-xs text-[#7C8CA6]">
              {tab === "bank"
                ? "Pay naira from your bank, receive USDC."
                : tab === "bridge"
                  ? `Move USDC from another chain to ${SETTLEMENT_CHAIN_LABEL}.`
                  : `Send USDC to your ${displayChain} address.`}
            </p>
          </div>
          <button
            onClick={handleClose}
            aria-label="Close"
            title={bridgeBusy ? "Deposit in progress" : "Close"}
            disabled={bridgeBusy}
            className="shrink-0 rounded-full p-2 text-[#7C8CA6] transition-colors enabled:hover:bg-[#FAF9F6] enabled:hover:text-[#0B1E3F] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <X size={18} />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-5 pt-1 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-6 sm:pb-6">
          <div className="mx-auto flex w-fit max-w-full gap-1.5 overflow-x-auto rounded-full bg-[#FAF9F6] p-1 scrollbar-hide">
            <button
              type="button"
              onClick={() => setTab("crypto")}
              disabled={bridgeBusy}
              aria-pressed={tab === "crypto"}
              className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                tab === "crypto"
                  ? "bg-[#2A5CE6] text-white"
                  : "text-[#3E4A6B] hover:bg-white"
              }`}
            >
              Crypto
            </button>
            {isSettlementChain ? (
              <button
                type="button"
                onClick={() => setTab("bridge")}
                disabled={bridgeBusy}
                aria-pressed={tab === "bridge"}
                className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                  tab === "bridge"
                    ? "bg-[#2A5CE6] text-white"
                    : "text-[#3E4A6B] hover:bg-white"
                }`}
              >
                Bridge
              </button>
            ) : null}
            {isSettlementChain && IS_MAINNET ? (
              <button
                type="button"
                onClick={() => setTab("bank")}
                disabled={bridgeBusy}
                aria-pressed={tab === "bank"}
                className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                  tab === "bank"
                    ? "bg-[#2A5CE6] text-white"
                    : "text-[#3E4A6B] hover:bg-white"
                }`}
              >
                Bank deposit
              </button>
            ) : null}
          </div>

          {tab === "bank" ? (
            <BankOnrampPanel onClose={handleClose} />
          ) : tab === "bridge" ? (
            <BridgeDepositPanel
              address={address}
              onClose={handleClose}
              onBusyChange={setBridgeBusy}
            />
          ) : (
            <>
              {/* Only the settlement chain (Arc) is offered as a deposit
                  network, so the chain switcher shows a single Arc tab. To
                  bring back the other networks, map over DEPOSIT_CHAINS
                  instead of filtering to the settlement chain. */}
              {/* <div className="flex flex-wrap gap-1.5 rounded-full bg-[#FAF9F6] p-1 w-fit">
                {DEPOSIT_CHAINS.filter((c) => c.isSettlement).map((c) => (
                  <button
                    key={c.value}
                    type="button"
                    onClick={() => setPickedChain(c.value)}
                    className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
                      selectedChain === c.value
                        ? "bg-[#2A5CE6] text-white"
                        : "text-[#3E4A6B] hover:bg-white"
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div> */}

              <div className="flex justify-center pt-2">
                <div className="relative rounded-xl border border-[#E5E9F2] p-4">
                  <div
                    ref={qrRef}
                    className="deposit-qr aspect-square w-[min(260px,calc(100vw-7rem))]"
                  />
                  <button
                    type="button"
                    onClick={handleCopy}
                    aria-label={copied ? "Address copied" : "Copy deposit address"}
                    title={copied ? "Copied" : "Copy deposit address"}
                    className={`absolute -top-3 -right-3 inline-flex h-9 w-9 items-center justify-center rounded-full border shadow-sm transition-all ${
                      copied
                        ? "border-emerald-200 bg-emerald-50 text-emerald-600"
                        : "border-[#E5E9F2] bg-white text-[#3E4A6B] hover:border-[#0B1E3F] hover:text-[#0B1E3F] hover:bg-[#F7F8FB]"
                    }`}
                  >
                    {copied ? <Check size={15} /> : <Copy size={15} />}
                  </button>
                </div>
              </div>

              <div className="mt-1 rounded-xl border border-[#E5EEFF] p-3.5 md:block hidden">
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold text-[#0B1E3F]">
                    Send only USDC on {displayChain}
                  </p>
                  <p className="text-[11px] leading-relaxed text-[#3E4A6B]">
                    Other assets or networks can&apos;t be recovered.
                  </p>
                  {isSettlementChain ? (
                    <button
                      type="button"
                      onClick={() => setTab("bridge")}
                      className="text-[11px] font-semibold text-[#2A5CE6] hover:underline"
                    >
                      Have USDC on Base or another chain? Bridge it →
                    </button>
                  ) : null}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      <style>{`
        @keyframes fadeIn { from { opacity: 0 } to { opacity: 1 } }
        @keyframes popIn {
          from { opacity: 0; transform: translateY(6px) scale(.98) }
          to   { opacity: 1; transform: translateY(0)   scale(1) }
        }
        @keyframes sheetUp {
          from { opacity: 0; transform: translateY(100%) }
          to   { opacity: 1; transform: translateY(0) }
        }
        .deposit-qr canvas,
        .deposit-qr svg {
          display: block;
          width: 100% !important;
          height: 100% !important;
        }
      `}</style>
    </div>,
    document.body
  );
}
