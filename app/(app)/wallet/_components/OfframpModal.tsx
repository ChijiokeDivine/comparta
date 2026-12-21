"use client";

// app/(app)/wallet/_components/OfframpModal.tsx
//
// USDC → naira payout modal for asset chains whose USDC sits outside the Arc
// bucket ledger (Base, Ethereum, Monad). Arc keeps using the normal transfer
// page bank-payout tab (/wallet/transfer?type=bank), which also offers the
// bucket picker. Reuses the same BankPayoutForm with a fixed source chain and
// the wallet's plain onchain balance.

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import { X } from "lucide-react";
import { chainLogo } from "@/lib/config/chainLogos";
import BankPayoutForm from "@/app/(app)/wallet/transfer/_components/BankPayoutForm";

const emptySubscribe = () => () => {};

interface OfframpModalProps {
  open: boolean;
  onClose: () => void;
  /** Internal Chain enum value, e.g. BASE / ETH_MAINNET / MONAD_MAINNET. */
  chain: string;
  chainLabel: string;
  /** Plain onchain USDC balance on `chain` as a decimal string. */
  onchainBalance: string;
}

export default function OfframpModal({
  open,
  onClose,
  chain,
  chainLabel,
  onchainBalance,
}: OfframpModalProps) {
  const mounted = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const handleClose = useCallback(() => onClose(), [onClose]);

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

  if (!open || !mounted) return null;

  const logo = chainLogo(chain);

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-end justify-center sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="offramp-title"
    >
      <button
        type="button"
        aria-label="Close offramp modal"
        onClick={handleClose}
        className="absolute inset-0 cursor-default bg-[#0B1E3F]/50 backdrop-blur-[2px] animate-[fadeIn_.15s_ease]"
        tabIndex={-1}
      />

      <div className="relative flex max-h-[92dvh] w-full max-w-[460px] flex-col overflow-hidden rounded-t-2xl bg-white shadow-[0_24px_80px_-20px_rgba(11,30,63,0.35)] animate-[popIn_.18s_ease] sm:rounded-2xl">
        <div className="flex items-start justify-between gap-4 px-6 pt-6">
          <div className="flex min-w-0 items-center gap-3">
            {logo ? (
              <Image
                src={logo.src}
                alt=""
                width={40}
                height={40}
                unoptimized
                className="h-10 w-10 shrink-0 rounded-full object-contain"
              />
            ) : (
              <span
                aria-hidden="true"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#F2F4F8] text-xs font-semibold text-[#3E4A6B]"
              >
                {chainLabel.slice(0, 1)}
              </span>
            )}
            <div className="min-w-0">
              <h2
                id="offramp-title"
                className="text-base font-semibold text-[#0B1E3F]"
              >
                Offramp USDC
              </h2>
              <p className="mt-0.5 truncate text-xs text-[#7C8CA6]">
                {chainLabel} · USDC → Naira bank payout
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            aria-label="Close"
            className="rounded-full p-2 text-[#7C8CA6] transition-colors hover:bg-[#FAF9F6] hover:text-[#0B1E3F]"
          >
            <X size={18} />
          </button>
        </div>

        <div className="overflow-y-auto px-6 pb-6 pt-5">
          <BankPayoutForm
            key={chain}
            buckets={[]}
            disabled={false}
            sourceChain={chain}
            chainLabel={chainLabel}
            onchainBalance={onchainBalance}
          />
        </div>
      </div>
    </div>,
    document.body
  );
}
