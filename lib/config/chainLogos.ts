// lib/config/chainLogos.ts
//
// Chain artwork lives in public/chain-logos/. Keys are matched by prefix so
// the same logo covers both mainnet and testnet enum values (BASE /
// BASE_SEPOLIA, ETH_MAINNET / ETH_SEPOLIA, ...). Client-safe: no env access.

export interface ChainLogo {
  prefix: string;
  src: string;
  alt: string;
}

export const CHAIN_LOGOS: ReadonlyArray<ChainLogo> = [
  { prefix: "ARC_", src: "/chain-logos/arc.svg", alt: "Arc" },
  { prefix: "ETH_", src: "/chain-logos/ethereum.png", alt: "Ethereum" },
  { prefix: "BASE", src: "/chain-logos/base.png", alt: "Base" },
  { prefix: "ARBITRUM", src: "/chain-logos/arbitrum.png", alt: "Arbitrum" },
  { prefix: "AVAX", src: "/chain-logos/avalanche.png", alt: "Avalanche" },
  { prefix: "OPTIMISM", src: "/chain-logos/optimism.png", alt: "Optimism" },
  { prefix: "POLYGON", src: "/chain-logos/polygon.png", alt: "Polygon" },
  { prefix: "SEI", src: "/chain-logos/sei.png", alt: "Sei" },
  { prefix: "SONIC", src: "/chain-logos/sonic.png", alt: "Sonic" },
  { prefix: "UNICHAIN", src: "/chain-logos/unichain.webp", alt: "Unichain" },
  { prefix: "WORLD_CHAIN", src: "/chain-logos/worldchain.png", alt: "World Chain" },
  { prefix: "HYPEREVM", src: "/chain-logos/hyperevm.png", alt: "HyperEVM" },
  { prefix: "MONAD", src: "/chain-logos/monad.png", alt: "Monad" },
];

export function chainLogo(chain: string): ChainLogo | null {
  return CHAIN_LOGOS.find(({ prefix }) => chain.startsWith(prefix)) ?? null;
}
