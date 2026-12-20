// app/pay/[slug]/_components/PayLinkWalletPanel.tsx
//
// Wallet step on the public payment-link page (app/pay/[slug]). Once a wallet
// checkout session exists, this shows the deposit address, its QR code, and a
// lazy-loaded connect-wallet flow — minimal, one screen, no extra prose.
"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { Check, Copy, Loader2 } from "lucide-react";
import { SETTLEMENT_CHAIN_LABEL } from "@/lib/config/clientChains";
import { SUPPORTED_CHAIN_MARKS } from "@/lib/config/supportedChains";

const ConnectWalletPanel = dynamic(
  () => import("@/app/components/ConnectWalletPanel"),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-24 items-center justify-center text-[#7C8CA6]">
        <Loader2 size={18} className="animate-spin" aria-hidden="true" />
      </div>
    ),
  }
);

interface PayLinkWalletPanelProps {
  /** Single-purpose deposit address issued for this checkout session. */
  address: string;
  /** Amount expected, as a decimal string (max 6 decimals). */
  amount: string;
  /** Display string for the amount, e.g. "25.00 USDC". */
  amountLabel: string;
  /** Called after a connected wallet broadcasts a payment. */
  onSent?: () => void;
}

export default function PayLinkWalletPanel({
  address,
  amount,
  amountLabel,
  onSent,
}: PayLinkWalletPanelProps) {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const qrRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  // QR is generated on demand — qr-code-styling is only fetched once the
  // wallet step is actually on screen.
  useEffect(() => {
    if (!address || !qrRef.current) return;
    let cancelled = false;
    const container = qrRef.current;
    void (async () => {
      const { default: QRCodeStyling } = await import("qr-code-styling");
      if (cancelled || !qrRef.current) return;
      const qr = new QRCodeStyling({
        width: 208,
        height: 208,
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
        image: "/chain-logos/arc.svg",
      });
      container.innerHTML = "";
      qr.append(container);
    })().catch(() => {
      // QR is a convenience — the address and connect-wallet flow still work.
    });
    return () => {
      cancelled = true;
    };
  }, [address]);

  async function handleCopyAddress() {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard unavailable — non-critical, no-op
    }
  }

  return (
    <div className="space-y-3.5">
      <div className="flex items-center justify-center gap-2 text-xs text-[#7C8CA6]">
        <span className="relative flex h-1.5 w-1.5">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#2A5CE6] opacity-60 motion-reduce:hidden" />
          <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-[#2A5CE6]" />
        </span>
        Waiting for {amountLabel}
      </div>

      {/* QR code */}
      <div className="flex justify-center">
        <div
          className="rounded-xl border border-[#E5E9F2] p-3"
          style={{ backgroundColor: "#FFFFFF" }}
        >
          <div
            ref={qrRef}
            role="img"
            aria-label={`QR code for the ${SETTLEMENT_CHAIN_LABEL} payment address`}
            className="h-[208px] w-[208px] overflow-hidden rounded-lg [&_canvas]:block [&_canvas]:h-full [&_canvas]:w-full [&_svg]:block [&_svg]:h-full [&_svg]:w-full"
          />
        </div>
      </div>

      {/* Address */}
      <div className="rounded-xl border border-[#E5E9F2] bg-[#FBFCFE] p-3">
        <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#7C8CA6]">
          {SETTLEMENT_CHAIN_LABEL} address
        </p>
        <div className="mt-1 flex items-start gap-2">
          <p className="min-w-0 flex-1 break-all font-mono text-[12px] leading-relaxed text-[#0B1E3F]">
            {address}
          </p>
          <button
            type="button"
            onClick={handleCopyAddress}
            aria-label={copied ? "Address copied" : "Copy wallet address"}
            title={copied ? "Copied" : "Copy wallet address"}
            className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-xl border bg-white transition-all duration-200 active:scale-90 ${
              copied
                ? "border-emerald-200 text-emerald-600"
                : "border-[#E5E9F2] text-[#3E4A6B] hover:border-[#2A5CE6] hover:text-[#2A5CE6]"
            }`}
          >
            {copied ? (
              <Check size={13} strokeWidth={3} aria-hidden="true" />
            ) : (
              <Copy size={13} aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Connect wallet */}
      <div className="border-t border-dashed border-[#E5E9F2] pt-3.5">
        <p className="mb-3 text-xs font-semibold text-[#0B1E3F]">Connect wallet</p>
        <ConnectWalletPanel
          address={address}
          amount={amount}
          amountLabel={amountLabel}
          onSent={onSent}
        />
      </div>

      {/* Supported chains */}
      <div
        className="flex flex-wrap items-center justify-center gap-2 pt-1"
        role="img"
        aria-label={`Supported chains: ${SUPPORTED_CHAIN_MARKS.map((chain) => chain.label).join(", ")}`}
      >
        {SUPPORTED_CHAIN_MARKS.map((chain) => (
          <Image
            key={chain.label}
            src={chain.logo}
            alt=""
            width={16}
            height={16}
            unoptimized
            title={chain.label}
            className="h-4 w-4 rounded-full object-contain opacity-80"
          />
        ))}
      </div>
    </div>
  );
}
