"use client";

// app/(app)/wallet/_components/AssetOfframpAction.tsx
//
// "Offramp" action on a wallet Assets row. The server only renders this for
// mainnet chains Paj supports (Arc, Base, Ethereum, Monad) once Paj is
// configured. Arc routes to the normal bank-payout transfer flow (which
// picks a bucket); the other chains open the plain-balance offramp modal.

import Link from "next/link";
import { useState } from "react";
import OfframpModal from "./OfframpModal";

const PILL_CLASS =
  "whitespace-nowrap rounded-full border border-[#E5E9F2] bg-white px-3 py-1.5 text-xs font-medium text-[#0B1E3F] transition-colors hover:bg-[#F7F8FB] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B1E3F]";

export default function AssetOfframpAction({
  chain,
  chainLabel,
  balance,
}: {
  chain: string;
  chainLabel: string;
  /** Plain onchain balance as a decimal string (used for non-Arc chains). */
  balance: string;
}) {
  const [open, setOpen] = useState(false);

  if (chain === "ARC_MAINNET") {
    return (
      <Link href="/wallet/transfer?type=bank" className={PILL_CLASS}>
        Offramp
      </Link>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={PILL_CLASS}
      >
        Offramp
      </button>
      <OfframpModal
        open={open}
        onClose={() => setOpen(false)}
        chain={chain}
        chainLabel={chainLabel}
        onchainBalance={balance}
      />
    </>
  );
}
