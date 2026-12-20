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
import {
  DEPOSIT_CHAINS,
  SETTLEMENT_CHAIN_LABEL,
} from "@/lib/config/clientChains";
import { chainLogo } from "@/lib/config/chainLogos";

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
  { value: "address", label: "Copy address", icon: Copy },
  { value: "qr", label: "QR code", icon: QrCode },
  { value: "connect", label: "Connect wallet", icon: Wallet },
];

const SUPPORTED_CHAINS = DEPOSIT_CHAINS.map((chain) => ({
  ...chain,
  logo: chainLogo(chain.value)?.src ?? null,
}));

const PRIMARY_BTN_STYLE = {
  "--btn-bg": "#2A5CE6",
  "--btn-bg-hover": "#2450d1",
  "--btn-edge": "#1A3FA8",
  "--btn-edge-hover": "#17358f",
  color: "#ffffff",
} as React.CSSProperties;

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
          color: "#2A5CE6",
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
      <p className="rounded-xl border border-[#E5E9F2] bg-[#FBFCFE] px-4 py-3 text-xs leading-relaxed text-[#7C8CA6]">
        This merchant hasn&apos;t finished setting up wallet payments yet.
        Check back soon.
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
              className={`flex flex-col items-center justify-center gap-1.5 rounded-xl border px-2 py-2.5 text-[11px] font-semibold transition-all duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2A5CE6] sm:flex-row sm:gap-2 sm:text-xs ${
                selected
                  ? "border-[#2A5CE6] bg-[#EEF4FF] text-[#0B1E3F] shadow-[0_8px_20px_-14px_rgba(42,92,230,0.6)]"
                  : "border-[#E5E9F2] bg-white text-[#5B6B85] hover:border-[#C9D4E8] hover:text-[#0B1E3F]"
              }`}
            >
              <Icon
                size={15}
                aria-hidden="true"
                className={selected ? "text-[#2A5CE6]" : "text-[#7C8CA6]"}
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
            <div className="rounded-xl border border-[#E5E9F2] bg-[#FBFCFE] p-3.5">
              <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#8A98B0]">
                Merchant wallet · {SETTLEMENT_CHAIN_LABEL}
              </p>
              <p className="mt-1.5 break-all font-mono text-[12.5px] leading-relaxed text-[#0B1E3F]">
                {address}
              </p>
            </div>
            <button
              type="button"
              onClick={handleCopyAddress}
              className="btn-3d w-full"
              style={PRIMARY_BTN_STYLE}
            >
              {copied ? (
                <Check size={16} strokeWidth={3} aria-hidden="true" />
              ) : (
                <Copy size={16} aria-hidden="true" />
              )}
              {copied ? "Address copied" : "Copy wallet address"}
            </button>
            <p className="text-center text-[11px] leading-relaxed text-[#7C8CA6]">
              Send USDC on {SETTLEMENT_CHAIN_LABEL} to this address. Paying from
              another chain? Use Connect wallet and we&apos;ll bridge it for
              you.
            </p>
          </div>
        )}

        {option === "qr" && (
          <div className="flex flex-col items-center">
            <div className="relative rounded-2xl border border-[#E5E9F2] bg-white p-3.5 shadow-[0_14px_36px_-22px_rgba(11,30,63,0.35)]">
              <div
                ref={qrRef}
                role="img"
                aria-label={`QR code for the merchant's ${SETTLEMENT_CHAIN_LABEL} address`}
                className="h-[220px] w-[220px] overflow-hidden rounded-lg [&_canvas]:block [&_canvas]:h-full [&_canvas]:w-full [&_svg]:block [&_svg]:h-full [&_svg]:w-full"
              />
              <button
                type="button"
                onClick={handleCopyAddress}
                aria-label={
                  copied ? "Address copied" : "Copy wallet address"
                }
                title={copied ? "Copied" : "Copy wallet address"}
                className={`absolute -right-3 -top-3 inline-flex h-9 w-9 items-center justify-center rounded-full border bg-white shadow-sm transition-all ${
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
            <p className="mt-3 text-center text-[11px] leading-relaxed text-[#7C8CA6]">
              Scan with your wallet app to get the merchant&apos;s{" "}
              {SETTLEMENT_CHAIN_LABEL} address. Send USDC on{" "}
              {SETTLEMENT_CHAIN_LABEL} only.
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
      <div className="mt-4 border-t border-dashed border-[#E5E9F2] pt-3.5">
        <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#8A98B0]">
          Supported chains
        </p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {SUPPORTED_CHAINS.map((chain) => (
            <span
              key={chain.value}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#E5E9F2] bg-white px-2.5 py-1 text-[11px] font-medium text-[#3E4A6B]"
            >
              {chain.logo ? (
                <Image
                  src={chain.logo}
                  alt=""
                  width={14}
                  height={14}
                  unoptimized
                  className="h-3.5 w-3.5 shrink-0 rounded-full object-contain"
                />
              ) : (
                <span className="h-1.5 w-1.5 rounded-full bg-[#C9D4E8]" />
              )}
              {chain.label}
            </span>
          ))}
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-[#7C8CA6]">
          Send USDC on {SETTLEMENT_CHAIN_LABEL} directly, or connect a wallet
          on any other supported chain and we&apos;ll bridge it to{" "}
          {SETTLEMENT_CHAIN_LABEL} for you.
        </p>
      </div>
    </div>
  );
}
