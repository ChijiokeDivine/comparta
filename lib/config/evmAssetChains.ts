// lib/config/evmAssetChains.ts
//
// Dependency-free metadata for the EVM chains surfaced on the wallet's Assets
// view. Values match the installed @circle-fin/app-kit chain definitions
// (chain id + native USDC contract address) and are used for read-only ERC-20
// balance queries (e.g. reconciliation / asset rows) when Circle is not
// available or a wallet has not been derived on a chain yet.
//
// RPC URLs are server-side only: resolve them via lib/config/network.ts's
// getChainRpcUrl(), which reads the chain's env override before falling back
// to the public default below.

export interface EvmAssetChainMetadata {
  readonly chainId: number;
  readonly usdcAddress: `0x${string}`;
  readonly defaultRpcUrl: string;
  /** Env variable that overrides defaultRpcUrl (e.g. an Alchemy endpoint). */
  readonly rpcEnvVar: string;
}

export const EVM_ASSET_CHAIN_METADATA: Readonly<
  Record<string, EvmAssetChainMetadata>
> = {
  // ── Mainnet ────────────────────────────────────────────────────────
  ARC_MAINNET: {
    chainId: 5042,
    usdcAddress: "0x3600000000000000000000000000000000000000",
    defaultRpcUrl: "https://rpc.mainnet.arc.io",
    rpcEnvVar: "ARC_MAINNET_RPC",
  },
  ETH_MAINNET: {
    chainId: 1,
    usdcAddress: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
    defaultRpcUrl: "https://ethereum-rpc.publicnode.com",
    rpcEnvVar: "ETH_MAINNET_RPC",
  },
  BASE: {
    chainId: 8453,
    usdcAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    defaultRpcUrl: "https://mainnet.base.org",
    rpcEnvVar: "BASE_MAINNET_RPC",
  },
  ARBITRUM: {
    chainId: 42161,
    usdcAddress: "0xaf88d065e77c8cc2239327c5edb3a432268e5831",
    defaultRpcUrl: "https://arb1.arbitrum.io/rpc",
    rpcEnvVar: "ARBITRUM_MAINNET_RPC",
  },
  AVAX: {
    chainId: 43114,
    usdcAddress: "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E",
    defaultRpcUrl: "https://api.avax.network/ext/bc/C/rpc",
    rpcEnvVar: "AVAX_MAINNET_RPC",
  },
  OPTIMISM: {
    chainId: 10,
    usdcAddress: "0x0b2c639c533813f4aa9d7837caf62653d097ff85",
    defaultRpcUrl: "https://mainnet.optimism.io",
    rpcEnvVar: "OPTIMISM_MAINNET_RPC",
  },
  POLYGON: {
    chainId: 137,
    usdcAddress: "0x3c499c542cef5e3811e1192ce70d8cc03d5c3359",
    defaultRpcUrl: "https://polygon.publicnode.com",
    rpcEnvVar: "POLYGON_MAINNET_RPC",
  },
  // Monad mainnet: plain onchain USDC + Paj bank offramp only (not a Circle
  // Gateway / Unified Balance chain). Native USDC address per Paj docs and
  // App Kit's Monad chain definition.
  MONAD_MAINNET: {
    chainId: 143,
    usdcAddress: "0x754704Bc059F8C67012fEd69BC8A327a5aafb603",
    defaultRpcUrl: "https://rpc.monad.xyz",
    rpcEnvVar: "MONAD_MAINNET_RPC",
  },

  // ── Testnet ────────────────────────────────────────────────────────
  ARC_TESTNET: {
    chainId: 5042002,
    usdcAddress: "0x3600000000000000000000000000000000000000",
    defaultRpcUrl: "https://rpc.testnet.arc.io",
    rpcEnvVar: "ARC_TESTNET_RPC",
  },
  ETH_SEPOLIA: {
    chainId: 11155111,
    usdcAddress: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
    defaultRpcUrl: "https://ethereum-sepolia-rpc.publicnode.com",
    rpcEnvVar: "ETH_SEPOLIA_RPC",
  },
  BASE_SEPOLIA: {
    chainId: 84532,
    usdcAddress: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    defaultRpcUrl: "https://sepolia.base.org",
    rpcEnvVar: "BASE_SEPOLIA_RPC",
  },
  ARBITRUM_SEPOLIA: {
    chainId: 421614,
    usdcAddress: "0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d",
    defaultRpcUrl: "https://sepolia-rollup.arbitrum.io/rpc",
    rpcEnvVar: "ARBITRUM_SEPOLIA_RPC",
  },
  AVAX_FUJI: {
    chainId: 43113,
    usdcAddress: "0x5425890298aed601595a70ab815c96711a31bc65",
    defaultRpcUrl: "https://api.avax-test.network/ext/bc/C/rpc",
    rpcEnvVar: "AVAX_FUJI_RPC",
  },
  OPTIMISM_SEPOLIA: {
    chainId: 11155420,
    usdcAddress: "0x5fd84259d66Cd46123540766Be93DFE6D43130D7",
    defaultRpcUrl: "https://sepolia.optimism.io",
    rpcEnvVar: "OPTIMISM_SEPOLIA_RPC",
  },
  POLYGON_AMOY: {
    chainId: 80002,
    usdcAddress: "0x41e94eb019c0762f9bfcf9fb1e58725bfb0e7582",
    defaultRpcUrl: "https://polygon-amoy-bor-rpc.publicnode.com",
    rpcEnvVar: "POLYGON_AMOY_RPC",
  },
};
