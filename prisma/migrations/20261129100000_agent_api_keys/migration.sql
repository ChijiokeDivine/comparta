-- Agent runtime credentials. The agent signs spends through Comparta's
-- backend with a revocable bearer token; Circle holds the actual key.

ALTER TABLE "agent_wallets"
    ADD COLUMN "agentApiKeyHash" TEXT,
    ADD COLUMN "agentApiKeyPrefix" TEXT,
    ADD COLUMN "agentApiKeyCreatedAt" TIMESTAMP(3),
    ADD COLUMN "agentApiKeyLastUsedAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "agent_wallets_agentApiKeyHash_key" ON "agent_wallets"("agentApiKeyHash");
