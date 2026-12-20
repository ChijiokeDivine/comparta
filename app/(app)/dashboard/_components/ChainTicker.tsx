"use client";

import Image from "next/image";
import { SUPPORTED_CHAIN_MARKS } from "@/lib/config/supportedChains";

// Minimal, responsive marquee of the chains Comparta can accept USDC from.
// The list is rendered twice inside one track so the CSS translate loop is
// seamless; hovering pauses it, and reduced-motion users get a scrollable row.
export default function ChainTicker() {
  return (
    <div
      className="group relative mt-3 overflow-hidden motion-reduce:overflow-x-auto"
      style={{
        maskImage:
          "linear-gradient(to right, transparent, black 12%, black 88%, transparent)",
        WebkitMaskImage:
          "linear-gradient(to right, transparent, black 12%, black 88%, transparent)",
      }}
    >
      <div className="flex w-max animate-[chainTicker_26s_linear_infinite] group-hover:[animation-play-state:paused] motion-reduce:animate-none">
        {[0, 1].map((copy) => (
          <ul
            key={copy}
            aria-hidden={copy === 1}
            className="flex shrink-0 items-center"
          >
            {SUPPORTED_CHAIN_MARKS.map((chain) => (
              <li
                key={chain.label}
                className="flex shrink-0 items-center gap-1.5 pr-5"
                title={chain.label}
              >
                <Image
                  src={chain.logo}
                  alt={copy === 0 ? chain.label : ""}
                  width={20}
                  height={20}
                  unoptimized
                  className="h-5 w-5 shrink-0 rounded-full object-contain"
                />
                <span className="whitespace-nowrap text-[11px] font-medium text-[#5B6B85]">
                  {chain.label}
                </span>
              </li>
            ))}
          </ul>
        ))}
      </div>
    </div>
  );
}
