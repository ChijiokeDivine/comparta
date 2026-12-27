// app/invoices/pay/[invoiceId]/_components/WalletPayPanel.tsx
//
// "Pay from a wallet" section on the public invoice page. Offers three ways
// to pay the merchant's Arc address:
//   1. Copy address   — manual send from any wallet.
//   2. QR code        — scan the merchant address with a wallet app.
//   3. Connect wallet — lazy-loaded, sends (or bridges) USDC automatically.
// Supported chains are listed underneath so payers know where they can pay
// from. QR and the wallet connector are loaded on demand to keep the page
// light for people who only need the address.
"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { Check, Copy, Loader2, QrCode, Wallet } from "lucide-react";
import { SETTLEMENT_CHAIN_LABEL } from "@/lib/config/clientChains";
import { SUPPORTED_CHAIN_MARKS } from "@/lib/config/supportedChains";

const ConnectWalletPanel = dynamic(() => import("@/app/components/ConnectWalletPanel"), {
  ssr: false,
  loading: () => (
    <div className="flex h-36 items-center justify-center text-[#7C8CA6]">
      <Loader2 size={18} className="animate-spin" aria-hidden="true" />
    </div>
  ),
});

type WalletOption = "address" | "qr" | "connect";

const OPTIONS: Array<{
  value: WalletOption;
  label: string;
  icon: typeof Copy;
}> = [
  { value: "address", label: "Address", icon: Copy },
  { value: "qr", label: "QR code", icon: QrCode },
  { value: "connect", label: "Connect", icon: Wallet },
];

const PRIMARY_BTN =
  "inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#0B1E3F] px-4 text-sm font-semibold text-white transition-colors duration-200 hover:bg-[#172A4D] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B1E3F]";

const OPTION_TAB =
  "flex items-center justify-center gap-1.5 rounded-lg border px-2 py-2.5 text-[11px] font-semibold transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B1E3F] sm:text-xs";

interface WalletPayPanelProps {
  /** Merchant's Arc receive address, or null if payouts aren't set up. */
  address: string | null;
  /** Invoice total as a decimal string (max 6 decimals). */
  amount: string;
  /** Display string for the total, e.g. "4,000.00 USDC". */
  amountLabel: string;
  /** Called after a connected-wallet payment is sent. */
  onSent?: () => void;
}

export default function WalletPayPanel({
  address,
  amount,
  amountLabel,
  onSent,
}: WalletPayPanelProps) {
  const [option, setOption] = useState<WalletOption>("address");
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

  // Build the QR lazily — qr-code-styling is sizeable and most payers only
  // need the address, so it's loaded only when the QR option is opened.
  useEffect(() => {
    if (option !== "qr" || !address || !qrRef.current) return;
    let cancelled = false;
    const container = qrRef.current;
    void (async () => {
      const { default: QRCodeStyling } = await import("qr-code-styling");
      if (cancelled || !qrRef.current) return;
      const qr = new QRCodeStyling({
        width: 220,
        height: 220,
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
          color: "#0B1E3F",
          type: "dot",
        },
        image: "/chain-logos/arc.svg",
      });
      container.innerHTML = "";
      qr.append(container);
    })().catch(() => {
      // QR is a convenience — the address and copy button still work.
    });
    return () => {
      cancelled = true;
    };
  }, [option, address]);

  async function handleCopyAddress() {
    if (!address) return;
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

  if (!address) {
    return (
      <p className="rounded-lg border border-[#E5E9F2] bg-[#FBFCFE] px-4 py-3 text-xs leading-relaxed text-[#7C8CA6]">
        Wallet payments aren&apos;t set up for this invoice yet.
      </p>
    );
  }

  return (
    <div>
      {/* Three wallet options */}
      <div
        role="tablist"
        aria-label="Wallet payment options"
        className="grid grid-cols-3 gap-1.5"
      >
        {OPTIONS.map(({ value, label, icon: Icon }) => {
          const selected = option === value;
          return (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setOption(value)}
              className={`${OPTION_TAB} ${
                selected
                  ? "border-[#0B1E3F] bg-[#F7F8FB] text-[#0B1E3F]"
                  : "border-[#E5E9F2] bg-white text-[#5B6B85] hover:border-[#C9D4E8] hover:text-[#0B1E3F]"
              }`}
            >
              <Icon
                size={15}
                aria-hidden="true"
                className={selected ? "text-[#0B1E3F]" : "text-[#7C8CA6]"}
              />
              {label}
            </button>
          );
        })}
      </div>

      {/* Selected option */}
      <div
        key={option}
        className="mt-3.5 animate-[payPanelIn_.28s_cubic-bezier(.22,1,.36,1)] motion-reduce:animate-none"
      >
        {option === "address" && (
          <div className="space-y-2.5">
            <div className="rounded-lg border border-[#E5E9F2] bg-[#FBFCFE] p-3.5">
              <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#8A98B0]">
                {SETTLEMENT_CHAIN_LABEL} address
              </p>
              <p className="mt-1.5 break-all font-mono text-[11px] leading-relaxed text-[#0B1E3F] sm:text-[12.5px]">
                {address}
              </p>
            </div>
            <button
              type="button"
              onClick={handleCopyAddress}
              className={PRIMARY_BTN}
            >
              {copied ? (
                <Check size={16} strokeWidth={3} aria-hidden="true" />
              ) : (
                <Copy size={16} aria-hidden="true" />
              )}
              {copied ? "Address copied" : "Copy address"}
            </button>
          </div>
        )}

        {option === "qr" && (
          <div className="flex flex-col items-center">
            <div className="relative rounded-lg border border-[#E5E9F2] bg-white p-3.5">
              <div
                ref={qrRef}
                role="img"
                aria-label={`QR code for the merchant's ${SETTLEMENT_CHAIN_LABEL} address`}
                className="h-[220px] w-[220px] overflow-hidden [&_canvas]:block [&_canvas]:h-full [&_canvas]:w-full [&_svg]:block [&_svg]:h-full [&_svg]:w-full"
              />
              <button
                type="button"
                onClick={handleCopyAddress}
                aria-label={
                  copied ? "Address copied" : "Copy wallet address"
                }
                title={copied ? "Copied" : "Copy wallet address"}
                className={`absolute -right-3 -top-3 inline-flex h-9 w-9 items-center justify-center rounded-lg border bg-white transition-colors duration-200 active:scale-90 ${
                  copied
                    ? "border-emerald-200 text-emerald-600"
                    : "border-[#E5E9F2] text-[#3E4A6B] hover:border-[#0B1E3F] hover:text-[#0B1E3F]"
                }`}
              >
                {copied ? (
                  <Check size={15} strokeWidth={3} aria-hidden="true" />
                ) : (
                  <Copy size={15} aria-hidden="true" />
                )}
              </button>
            </div>
            <p className="mt-3 text-center text-[11px] text-[#7C8CA6]">
              Scan with your wallet app.
            </p>
          </div>
        )}

        {option === "connect" && (
          <ConnectWalletPanel
            address={address}
            amount={amount}
            amountLabel={amountLabel}
            onSent={onSent}
          />
        )}
      </div>

      {/* Supported chains */}
      <div
        className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-[#EEF2F7] pt-3.5"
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
