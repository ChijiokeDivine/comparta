// lib/config/supportedChains.ts
//
// Lightweight display list of the chains a payer can pay USDC from (Arc
// directly, plus every chain Comparta bridges to Arc via CCTP v2). Kept free
// of the App Kit chain imports in lib/config/bridgeChains.ts so simple UI
// like the dashboard ticker doesn't pull the SDK into its bundle.

export interface SupportedChainMark {
  readonly label: string;
  readonly logo: string;
}

export const SUPPORTED_CHAIN_MARKS: ReadonlyArray<SupportedChainMark> = [
  { label: "Arc", logo: "/chain-logos/arc.svg" },
  { label: "Base", logo: "/chain-logos/base.png" },
  { label: "Arbitrum", logo: "/chain-logos/arbitrum.png" },
  { label: "Optimism", logo: "/chain-logos/optimism.png" },
  { label: "Polygon", logo: "/chain-logos/polygon.png" },
  { label: "Avalanche", logo: "/chain-logos/avalanche.png" },
  { label: "Unichain", logo: "/chain-logos/unichain.webp" },
  { label: "World Chain", logo: "/chain-logos/worldchain.png" },
  { label: "HyperEVM", logo: "/chain-logos/hyperevm.png" },
  { label: "Sei", logo: "/chain-logos/sei.png" },
  { label: "Sonic", logo: "/chain-logos/sonic.png" },
  { label: "Monad", logo: "/chain-logos/monad.png" },
  { label: "Ethereum", logo: "/chain-logos/ethereum.png" },
];
