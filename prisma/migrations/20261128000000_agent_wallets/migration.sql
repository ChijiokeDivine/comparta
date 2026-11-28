-- One CompartaAgentWallet contract per organization, deployed by the org's
-- own Circle wallet through CompartaAgentWalletFactory.

-- CreateTable
CREATE TABLE "agent_wallets" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "chain" "Chain" NOT NULL DEFAULT 'ARC_MAINNET',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agent_wallets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "agent_wallets_orgId_key" ON "agent_wallets"("orgId");

-- CreateIndex
CREATE UNIQUE INDEX "agent_wallets_address_key" ON "agent_wallets"("address");

-- CreateIndex
CREATE INDEX "agent_wallets_orgId_idx" ON "agent_wallets"("orgId");

-- AddForeignKey
ALTER TABLE "agent_wallets" ADD CONSTRAINT "agent_wallets_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
