-- Give each agent vault its own Circle developer-controlled wallet so the
-- agent can spend without ever handling a private key. Nullable for vaults
-- provisioned before this change; the backend fills them in on first use.

ALTER TABLE "agent_wallets"
    ADD COLUMN "agentCircleWalletId" TEXT,
    ADD COLUMN "agentAddress" TEXT;

CREATE UNIQUE INDEX "agent_wallets_agentCircleWalletId_key" ON "agent_wallets"("agentCircleWalletId");
CREATE UNIQUE INDEX "agent_wallets_agentAddress_key" ON "agent_wallets"("agentAddress");
