ALTER TABLE "Product" ADD COLUMN "publicationHoldReason" TEXT;
CREATE INDEX "Product_lojaID_publicationHoldReason_idx" ON "Product"("lojaID", "publicationHoldReason");
