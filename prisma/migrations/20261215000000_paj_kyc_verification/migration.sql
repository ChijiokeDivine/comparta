-- Paj Cash per-user KYC verification + KYC webhook URL.

-- CreateEnum
CREATE TYPE "PajKycStatus" AS ENUM ('UNVERIFIED', 'OTP_SENT', 'IN_REVIEW', 'VERIFIED', 'DECLINED');

-- CreateTable
CREATE TABLE "paj_kyc_verifications" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "externalUserId" TEXT NOT NULL,
    "status" "PajKycStatus" NOT NULL DEFAULT 'UNVERIFIED',
    "tier" INTEGER,
    "verifiedAt" TIMESTAMP(3),
    "declineCode" TEXT,
    "sessionCipher" TEXT,
    "sessionExpiresAt" TIMESTAMP(3),
    "consentVersion" TEXT,
    "consentAcceptedAt" TIMESTAMP(3),
    "lastSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "paj_kyc_verifications_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "paj_webhook_configs" ADD COLUMN "kycWebhookUrl" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "paj_kyc_verifications_userId_key" ON "paj_kyc_verifications"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "paj_kyc_verifications_externalUserId_key" ON "paj_kyc_verifications"("externalUserId");

-- CreateIndex
CREATE INDEX "paj_kyc_verifications_status_idx" ON "paj_kyc_verifications"("status");

-- AddForeignKey
ALTER TABLE "paj_kyc_verifications" ADD CONSTRAINT "paj_kyc_verifications_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
