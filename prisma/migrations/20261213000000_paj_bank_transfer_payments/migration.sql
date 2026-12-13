-- Paj FIAT payments for invoices and payment links.

-- AlterEnum
ALTER TYPE "PaymentMethod" ADD VALUE IF NOT EXISTS 'TRANSFER';

-- AlterTable
ALTER TABLE "payment_link_payments" ADD COLUMN "pajPaymentId" TEXT,
ADD COLUMN "pajPayment" JSONB;

-- CreateIndex
CREATE UNIQUE INDEX "payment_link_payments_pajPaymentId_key" ON "payment_link_payments"("pajPaymentId");

-- AlterTable
ALTER TABLE "paj_webhook_configs" ADD COLUMN "paymentWebhookUrl" TEXT;
