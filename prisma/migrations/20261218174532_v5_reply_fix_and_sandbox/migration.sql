-- AlterTable
ALTER TABLE "Transaction" ADD COLUMN     "is_test" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "telegramMessageId" INTEGER;

-- CreateTable
CREATE TABLE "PendingDraft" (
    "id" TEXT NOT NULL,
    "chatId" BIGINT NOT NULL,
    "previewMessageId" INTEGER,
    "originalTxId" INTEGER,
    "previousState" JSONB,
    "proposedActions" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "is_test" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PendingDraft_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PendingDraft_previewMessageId_status_idx" ON "PendingDraft"("previewMessageId", "status");

-- CreateIndex
CREATE INDEX "PendingDraft_chatId_status_idx" ON "PendingDraft"("chatId", "status");

-- CreateIndex
CREATE INDEX "PendingDraft_is_test_idx" ON "PendingDraft"("is_test");

-- CreateIndex
CREATE INDEX "Transaction_telegramMessageId_idx" ON "Transaction"("telegramMessageId");

-- CreateIndex
CREATE INDEX "Transaction_batchId_idx" ON "Transaction"("batchId");

-- CreateIndex
CREATE INDEX "Transaction_is_deleted_is_test_idx" ON "Transaction"("is_deleted", "is_test");
