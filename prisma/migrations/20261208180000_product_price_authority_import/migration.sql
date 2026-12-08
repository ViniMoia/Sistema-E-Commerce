CREATE TYPE "ProductPriceAuthority" AS ENUM ('LEGACY_UNCLASSIFIED', 'NUVEMSHOP_SINGLE', 'ERP_SHEET', 'MANUAL');
ALTER TABLE "Product"
  ADD COLUMN "priceAuthority" "ProductPriceAuthority" NOT NULL DEFAULT 'LEGACY_UNCLASSIFIED',
  ADD COLUMN "barcode" TEXT,
  ADD COLUMN "lastPriceAppliedAt" TIMESTAMP(3),
  ADD COLUMN "lastRemotePriceCheckedAt" TIMESTAMP(3);
CREATE INDEX "Product_lojaID_barcode_idx" ON "Product"("lojaID", "barcode");

CREATE TABLE "PriceImport" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "lojaID" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "fileHash" VARCHAR(64) NOT NULL,
  "planHash" VARCHAR(64) NOT NULL,
  "plan" JSONB NOT NULL,
  "status" VARCHAR(24) NOT NULL DEFAULT 'RUNNING',
  "nextChunk" INTEGER NOT NULL DEFAULT 0,
  "chunkCount" INTEGER NOT NULL,
  "changed" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PriceImport_lojaID_fkey" FOREIGN KEY ("lojaID") REFERENCES "Loja"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PriceImport_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PriceImport_chunkCount_check" CHECK ("chunkCount" >= 0),
  CONSTRAINT "PriceImport_nextChunk_check" CHECK ("nextChunk" >= 0)
);
CREATE INDEX "PriceImport_lojaID_createdAt_idx" ON "PriceImport"("lojaID", "createdAt");
CREATE INDEX "PriceImport_actorId_createdAt_idx" ON "PriceImport"("actorId", "createdAt");

CREATE TABLE "CatalogSyncState" (
  "lojaID" TEXT NOT NULL,
  "remoteProductId" TEXT NOT NULL,
  "requestedGeneration" INTEGER NOT NULL DEFAULT 0,
  "appliedGeneration" INTEGER NOT NULL DEFAULT 0,
  "lastAttemptAt" TIMESTAMP(3),
  "lastCheckedAt" TIMESTAMP(3),
  "lastErrorCode" VARCHAR(64),
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CatalogSyncState_pkey" PRIMARY KEY ("lojaID", "remoteProductId"),
  CONSTRAINT "CatalogSyncState_lojaID_fkey" FOREIGN KEY ("lojaID") REFERENCES "Loja"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "CatalogSyncState_lojaID_updatedAt_idx" ON "CatalogSyncState"("lojaID", "updatedAt");

CREATE TABLE "CatalogReconciliationCursor" (
  "lojaID" TEXT NOT NULL PRIMARY KEY,
  "lastRemoteProductId" TEXT,
  "completedCycles" INTEGER NOT NULL DEFAULT 0,
  "lastScanAt" TIMESTAMP(3),
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CatalogReconciliationCursor_lojaID_fkey" FOREIGN KEY ("lojaID") REFERENCES "Loja"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
