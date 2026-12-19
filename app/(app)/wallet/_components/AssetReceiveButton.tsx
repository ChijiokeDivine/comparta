// app/(app)/wallet/_components/AssetReceiveButton.tsx
"use client";

import { useState } from "react";
import DepositModal from "@/app/components/DepositModal";

export default function AssetReceiveButton({
  address,
  chain,
}: {
  address: string;
  chain: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-full border border-[#E5E9F2] bg-white px-3 py-1.5 text-xs font-medium text-[#0B1E3F] transition-colors hover:bg-[#F7F8FB] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B1E3F]"
      >
        Receive
      </button>
      <DepositModal
        open={open}
        onClose={() => setOpen(false)}
        address={address}
        chain={chain}
      />
    </>
  );
}
