-- Add Monad mainnet: plain onchain USDC + Paj bank offramp only.
-- Not a Circle Gateway / Unified Balance chain, so networkProfiles keeps it
-- out of unifiedBalanceChains / depositSourceChains / assetChains and lists
-- it under plainAssetChains instead.

ALTER TYPE "Chain" ADD VALUE IF NOT EXISTS 'MONAD_MAINNET';
