// lib/config/bridgeChains.ts
//
// Client-safe metadata for the chains Comparta can deposit USDC FROM into
// Arc via CCTP v2 (Circle App Kit's `kit.bridge`). Kept separate from
// lib/config/clientChains.ts on purpose: this module imports App Kit's chain
// definitions, which should only be pulled into the browser bundle when the
// bridge panel is actually opened.
//
// The source list mirrors the CCTP-v2-capable chains Comparta already knows
// about in lib/config/networkProfiles.ts. Arc itself is never a source here —
// on Arc the normal "send to this address" flow is already instant.

import {
  Arbitrum,
  ArbitrumSepolia,
  Arc,
  ArcTestnet,
  Base,
  BaseSepolia,
  Ethereum,
  EthereumSepolia,
} from "@circle-fin/app-kit/chains";
import { CLIENT_NETWORK_PROFILE } from "./clientChains";
import type { AppKitChainCode } from "./networkProfiles";

export interface BridgeSourceChain {
  /** App Kit chain literal passed to `kit.bridge()` (e.g. "Base"). */
  readonly chain: AppKitChainCode;
  readonly label: string;
  readonly chainId: number;
  readonly usdcAddress: `0x${string}`;
  readonly rpcUrl: string;
  /** Explorer root, without a trailing `/tx/{hash}`. */
  readonly explorerBaseUrl: string;
  readonly nativeCurrency: {
    readonly name: string;
    readonly symbol: string;
    readonly decimals: number;
  };
  /** Chain mark under /public. */
  readonly logo: string;
}

interface AppKitChainDefinition {
  readonly chain: string;
  readonly name: string;
  readonly chainId: number;
  readonly usdcAddress: string;
  readonly rpcEndpoints: readonly string[];
  readonly explorerUrl: string;
  readonly nativeCurrency: {
    readonly name: string;
    readonly symbol: string;
    readonly decimals: number;
  };
}

function toSourceChain(
  definition: AppKitChainDefinition,
  logo: string
): BridgeSourceChain {
  return {
    chain: definition.chain as AppKitChainCode,
    label: definition.name,
    chainId: definition.chainId,
    usdcAddress: definition.usdcAddress as `0x${string}`,
    rpcUrl: definition.rpcEndpoints[0] ?? "",
    explorerBaseUrl: definition.explorerUrl.replace(/\/tx\/\{hash\}$/, ""),
    nativeCurrency: {
      name: definition.nativeCurrency.name,
      symbol: definition.nativeCurrency.symbol,
      decimals: definition.nativeCurrency.decimals,
    },
    logo,
  };
}

/**
 * Ordered by usefulness for Comparta's customers: Base first (where most
 * inbound USDC already sits), then Arbitrum, then Ethereum. L2s lead because
 * their gas is dramatically cheaper for the source-chain burn.
 */
export const BRIDGE_SOURCE_CHAINS: readonly BridgeSourceChain[] =
  CLIENT_NETWORK_PROFILE.isMainnet
    ? [
        toSourceChain(Base, "/chain-logos/base.png"),
        toSourceChain(Arbitrum, "/chain-logos/arbitrum.png"),
        toSourceChain(Ethereum, "/chain-logos/ethereum.png"),
      ]
    : [
        toSourceChain(BaseSepolia, "/chain-logos/base.png"),
        toSourceChain(ArbitrumSepolia, "/chain-logos/arbitrum.png"),
        toSourceChain(EthereumSepolia, "/chain-logos/ethereum.png"),
      ];

/** App Kit chain literal for the settlement side ("Arc" / "Arc_Testnet"). */
export const BRIDGE_SETTLEMENT_CHAIN: AppKitChainCode =
  CLIENT_NETWORK_PROFILE.appKitChain;

/** Explorer root for the settlement chain, from the same SDK definition. */
export const BRIDGE_SETTLEMENT_EXPLORER_URL = (
  CLIENT_NETWORK_PROFILE.isMainnet ? Arc.explorerUrl : ArcTestnet.explorerUrl
).replace(/\/tx\/\{hash\}$/, "");
