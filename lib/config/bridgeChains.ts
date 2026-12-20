// lib/config/bridgeChains.ts
//
// Client-safe metadata for the chains Comparta can deposit USDC FROM into
// Arc via CCTP v2 (Circle App Kit's `kit.bridge`). Kept separate from
// lib/config/clientChains.ts on purpose: this module imports App Kit's chain
// definitions, which should only be pulled into the browser bundle when the
// bridge panel is actually opened.
//
// The source list covers the CCTP-v2-capable chains Comparta supports: the
// chains wired in lib/config/networkProfiles.ts plus Monad (mainnet) and
// Monad Testnet, which App Kit's BridgeChain enum supports even though its
// UnifiedBalanceChain enum doesn't. Arc itself is never a source here — on
// Arc the normal "send to this address" flow is already instant.

import {
  Arbitrum,
  ArbitrumSepolia,
  Arc,
  ArcTestnet,
  Avalanche,
  AvalancheFuji,
  Base,
  BaseSepolia,
  Ethereum,
  EthereumSepolia,
  HyperEVM,
  HyperEVMTestnet,
  Optimism,
  OptimismSepolia,
  Polygon,
  PolygonAmoy,
  Sei,
  SeiTestnet,
  Sonic,
  SonicTestnet,
  Unichain,
  UnichainSepolia,
  WorldChain,
  WorldChainSepolia,
} from "@circle-fin/app-kit/chains";
import { CLIENT_NETWORK_PROFILE } from "./clientChains";
import type { AppKitChainCode } from "./networkProfiles";

/**
 * App Kit bridge chain literal. Every Unified Balance chain is also a CCTP v2
 * bridge chain; Monad and Monad Testnet are bridge-only in App Kit 1.19 (they
 * are in its BridgeChain enum, not UnifiedBalanceChain).
 */
export type BridgeChainCode = AppKitChainCode | "Monad" | "Monad_Testnet";

export interface BridgeSourceChain {
  /** App Kit chain literal passed to `kit.bridge()` (e.g. "Base"). */
  readonly chain: BridgeChainCode;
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

// @circle-fin/app-kit@1.19 knows Monad (143) and Monad Testnet (10143)
// internally — both are in its BridgeChain enum and chain registry, and its
// bridge resolves the "Monad" / "Monad_Testnet" literals — but its
// `./chains` subpath doesn't re-export those definitions yet. Mirrored from
// the installed package's chains.mjs so `toSourceChain` can still surface
// them; drop these once the subpath exports Monad directly.
const MONAD_CHAIN: AppKitChainDefinition = {
  chain: "Monad",
  name: "Monad",
  chainId: 143,
  usdcAddress: "0x754704Bc059F8C67012fEd69BC8A327a5aafb603",
  rpcEndpoints: ["https://rpc.monad.xyz"],
  explorerUrl: "https://monadscan.com/tx/{hash}",
  nativeCurrency: { name: "Monad", symbol: "MON", decimals: 18 },
};

const MONAD_TESTNET_CHAIN: AppKitChainDefinition = {
  chain: "Monad_Testnet",
  name: "Monad Testnet",
  chainId: 10143,
  usdcAddress: "0x534b2f3A21130d7a60830c2Df862319e593943A3",
  rpcEndpoints: ["https://testnet-rpc.monad.xyz"],
  explorerUrl: "https://testnet.monadscan.com/tx/{hash}",
  nativeCurrency: { name: "Monad", symbol: "MON", decimals: 18 },
};

function toSourceChain(
  definition: AppKitChainDefinition,
  logo: string,
  overrides?: Partial<Pick<BridgeSourceChain, "nativeCurrency">>
): BridgeSourceChain {
  return {
    chain: definition.chain as BridgeChainCode,
    label: definition.name,
    chainId: definition.chainId,
    usdcAddress: definition.usdcAddress as `0x${string}`,
    rpcUrl: definition.rpcEndpoints[0] ?? "",
    explorerBaseUrl: definition.explorerUrl.replace(/\/tx\/\{hash\}$/, ""),
    nativeCurrency: overrides?.nativeCurrency ?? {
      name: definition.nativeCurrency.name,
      symbol: definition.nativeCurrency.symbol,
      decimals: definition.nativeCurrency.decimals,
    },
    logo,
  };
}

// Unichain is an OP Stack L2 and pays gas in ETH, but the installed App Kit
// chain definition lists UNI. Override it so wallet_addEthereumChain and the
// fee tooltip show the right gas token.
const ETH_NATIVE_CURRENCY = {
  name: "Ether",
  symbol: "ETH",
  decimals: 18,
} as const;

/**
 * Ordered by usefulness for Comparta's customers: Base first (where most
 * inbound USDC already sits), then the other major L2s, then Ethereum and
 * newer chains. L2s lead because their gas is dramatically cheaper for the
 * source-chain burn.
 */
export const BRIDGE_SOURCE_CHAINS: readonly BridgeSourceChain[] =
  CLIENT_NETWORK_PROFILE.isMainnet
    ? [
        toSourceChain(Base, "/chain-logos/base.png"),
        toSourceChain(Arbitrum, "/chain-logos/arbitrum.png"),
        toSourceChain(Optimism, "/chain-logos/optimism.png"),
        toSourceChain(Polygon, "/chain-logos/polygon.png"),
        toSourceChain(Avalanche, "/chain-logos/avalanche.png"),
        toSourceChain(Unichain, "/chain-logos/unichain.webp", {
          nativeCurrency: ETH_NATIVE_CURRENCY,
        }),
        toSourceChain(WorldChain, "/chain-logos/worldchain.png"),
        toSourceChain(HyperEVM, "/chain-logos/hyperevm.png"),
        toSourceChain(Sei, "/chain-logos/sei.png"),
        toSourceChain(Sonic, "/chain-logos/sonic.png"),
        toSourceChain(MONAD_CHAIN, "/chain-logos/monad.png"),
        toSourceChain(Ethereum, "/chain-logos/ethereum.png"),
      ]
    : [
        toSourceChain(BaseSepolia, "/chain-logos/base.png"),
        toSourceChain(ArbitrumSepolia, "/chain-logos/arbitrum.png"),
        toSourceChain(OptimismSepolia, "/chain-logos/optimism.png"),
        toSourceChain(PolygonAmoy, "/chain-logos/polygon.png"),
        toSourceChain(AvalancheFuji, "/chain-logos/avalanche.png"),
        toSourceChain(UnichainSepolia, "/chain-logos/unichain.webp", {
          nativeCurrency: ETH_NATIVE_CURRENCY,
        }),
        toSourceChain(WorldChainSepolia, "/chain-logos/worldchain.png"),
        toSourceChain(HyperEVMTestnet, "/chain-logos/hyperevm.png"),
        toSourceChain(SeiTestnet, "/chain-logos/sei.png"),
        toSourceChain(SonicTestnet, "/chain-logos/sonic.png"),
        toSourceChain(MONAD_TESTNET_CHAIN, "/chain-logos/monad.png"),
        toSourceChain(EthereumSepolia, "/chain-logos/ethereum.png"),
      ];

/** App Kit chain literal for the settlement side ("Arc" / "Arc_Testnet"). */
export const BRIDGE_SETTLEMENT_CHAIN: AppKitChainCode =
  CLIENT_NETWORK_PROFILE.appKitChain;

/** Explorer root for the settlement chain, from the same SDK definition. */
export const BRIDGE_SETTLEMENT_EXPLORER_URL = (
  CLIENT_NETWORK_PROFILE.isMainnet ? Arc.explorerUrl : ArcTestnet.explorerUrl
).replace(/\/tx\/\{hash\}$/, "");
