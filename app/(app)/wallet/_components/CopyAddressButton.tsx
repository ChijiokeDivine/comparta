// app/(app)/wallet/_components/CopyAddressButton.tsx
"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";

export default function CopyAddressButton({ address }: { address: string }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard API unavailable - silently no-op, nothing financial at stake
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={handleCopy}
        aria-label={copied ? "Address copied" : "Copy wallet address"}
        title={copied ? "Copied" : "Copy address"}
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#7C8CA6] transition-colors hover:bg-[#F2F4F8] hover:text-[#0B1E3F] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B1E3F]"
      >
        {copied ? <Check size={16} /> : <Copy size={16} />}
      </button>
      <span className="sr-only" role="status" aria-live="polite">
        {copied ? "Address copied" : ""}
      </span>
    </>
  );
}
