-- CompartaClaim: email / link claims escrowed in the CompartaClaim contract
-- on Arc (see lib/claims/*). Adds the off-chain Claim record, a dedicated
-- OTP purpose for email-claim verification, and a CLAIM ledger reference type
-- so a bucket can be debited at creation and credited back on reclaim.

-- CreateEnum
CREATE TYPE "ClaimStatus" AS ENUM ('PENDING', 'ACTIVE', 'CLAIMED', 'RECLAIMING', 'RECLAIMED', 'FAILED');

-- CreateEnum
CREATE TYPE "ClaimMethod" AS ENUM ('LINK', 'EMAIL');

-- AlterEnum
ALTER TYPE "LedgerReferenceType" ADD VALUE IF NOT EXISTS 'CLAIM';

-- AlterEnum
ALTER TYPE "OtpPurpose" ADD VALUE IF NOT EXISTS 'CLAIM_EMAIL';

-- CreateTable
CREATE TABLE "claims" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "walletId" TEXT NOT NULL,
    "fromLedgerAccountId" TEXT NOT NULL,
    "createdByUserId" TEXT,
    "claimId" TEXT NOT NULL,
    "salt" TEXT NOT NULL,
    "senderAddress" TEXT NOT NULL,
    "amount" BIGINT NOT NULL,
    "recipientEmail" TEXT NOT NULL,
    "emailSalt" TEXT NOT NULL,
    "emailHash" TEXT NOT NULL,
    "linkKeyAddress" TEXT NOT NULL,
    "memo" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "contractAddress" TEXT,
    "circleApproveTxId" TEXT,
    "circleCreateTxId" TEXT,
    "status" "ClaimStatus" NOT NULL DEFAULT 'PENDING',
    "claimMethod" "ClaimMethod",
    "claimedByAddress" TEXT,
    "claimTxHash" TEXT,
    "claimedAt" TIMESTAMP(3),
    "approveTxHash" TEXT,
    "createTxHash" TEXT,
    "reclaimTxHash" TEXT,
    "reclaimedAt" TIMESTAMP(3),
    "ledgerCreditedAt" TIMESTAMP(3),
    "emailedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "claims_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "claims_claimId_key" ON "claims"("claimId");

-- CreateIndex
CREATE INDEX "claims_orgId_status_idx" ON "claims"("orgId", "status");

-- CreateIndex
CREATE INDEX "claims_orgId_createdAt_idx" ON "claims"("orgId", "createdAt");

-- CreateIndex
CREATE INDEX "claims_status_expiresAt_idx" ON "claims"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "claims_senderAddress_idx" ON "claims"("senderAddress");

-- AddForeignKey
ALTER TABLE "claims" ADD CONSTRAINT "claims_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "claims" ADD CONSTRAINT "claims_walletId_fkey" FOREIGN KEY ("walletId") REFERENCES "wallets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "claims" ADD CONSTRAINT "claims_fromLedgerAccountId_fkey" FOREIGN KEY ("fromLedgerAccountId") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
