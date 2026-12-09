import { createHash } from 'node:crypto';
import { Prisma, ProductPriceAuthority } from '@prisma/client';
import prisma from '@/lib/prisma';
import { CommerceLocks } from '@/lib/commerce/locks';
import { samePair, validPair } from '@/lib/product-pricing';
import { verifyPricePlan, type PricePlan } from '@/lib/integrations/smb-price-sheet';

const CHUNK_SIZE = 50;

export class PriceImportConflict extends Error {}

export async function beginPriceImport(token: string, lojaID: string, actorId: string) {
  const plan = verifyPricePlan(token, lojaID, actorId);
  const planHash = createHash('sha256').update(token).digest('hex');
  const chunkCount = Math.ceil(plan.entries.length / CHUNK_SIZE);
  let operation = await prisma.priceImport.findUnique({ where: { id: plan.operationId } });
  if (!operation) {
    try {
      operation = await prisma.priceImport.create({ data: {
        id: plan.operationId, lojaID, actorId, fileHash: plan.fileHash, planHash,
        plan: plan as unknown as Prisma.InputJsonValue, chunkCount,
        status: chunkCount ? 'RUNNING' : 'COMPLETED',
      } });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
      operation = await prisma.priceImport.findUniqueOrThrow({ where: { id: plan.operationId } });
    }
  }
  if (operation.lojaID !== lojaID || operation.actorId !== actorId || operation.planHash !== planHash) {
    throw new PriceImportConflict('PRICE_IMPORT_IDENTITY_CONFLICT');
  }
  return continuePriceImport(plan.operationId, lojaID, actorId);
}

export async function getPriceImport(id: string, lojaID: string, actorId: string) {
  const operation = await prisma.priceImport.findFirst({ where: { id, lojaID, actorId }, select: {
    id: true, status: true, nextChunk: true, chunkCount: true, changed: true, createdAt: true,
  } });
  if (!operation) throw new PriceImportConflict('PRICE_IMPORT_NOT_FOUND');
  return operation;
}

export async function listPriceImports(lojaID: string, actorId: string) {
  return prisma.priceImport.findMany({ where: { lojaID, actorId }, orderBy: { createdAt: 'desc' }, take: 20,
    select: { id: true, status: true, nextChunk: true, chunkCount: true, changed: true, createdAt: true } });
}

export async function continuePriceImport(id: string, lojaID: string, actorId: string) {
  try {
  return await prisma.$transaction(async tx => {
    const importKey = `price-import:${lojaID}:${id}`;
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${importKey}, 0))::text AS locked`;
    const operation = await tx.priceImport.findFirst({ where: { id, lojaID, actorId } });
    if (!operation) throw new PriceImportConflict('PRICE_IMPORT_NOT_FOUND');
    if (operation.status === 'CONFLICT' || operation.status === 'EXPIRED') throw new PriceImportConflict(`PRICE_IMPORT_${operation.status}`);
    if (operation.nextChunk >= operation.chunkCount) return {
      id, status: operation.status, nextChunk: operation.nextChunk, chunkCount: operation.chunkCount, changed: operation.changed,
    };
    const plan = operation.plan as unknown as PricePlan;
    if (plan.expiresAt < Date.now()) throw new PriceImportConflict('PRICE_PLAN_EXPIRED');
    if (operation.chunkCount !== Math.ceil(plan.entries.length / CHUNK_SIZE)) throw new PriceImportConflict('PRICE_PLAN_INVALID');
    const chunk = plan.entries.slice(operation.nextChunk * CHUNK_SIZE, (operation.nextChunk + 1) * CHUNK_SIZE);
    const locks = new CommerceLocks(tx);
    await locks.acquire('product', chunk.map(entry => entry.productId));
    const products = await tx.product.findMany({ where: { id: { in: chunk.map(entry => entry.productId) }, lojaID } });
    const byId = new Map(products.map(product => [product.id, product]));
    if (byId.size !== chunk.length) throw new PriceImportConflict('PRICE_IMPORT_PRODUCT_CHANGED');
    let changed = 0;
    for (const entry of chunk) {
      const product = byId.get(entry.productId)!;
      const before = { price: product.price.toFixed(2), pixPrice: product.pixPrice?.toFixed(2) ?? null };
      const currentCodes = [product.sku?.trim(), product.barcode?.trim()];
      if (product.retiredAt || product.catalogVersion !== entry.version || !samePair(before, entry.before) ||
          product.priceAuthority !== entry.beforeAuthority || product.publicationHoldReason !== entry.beforeHold ||
          !currentCodes.includes(entry.code) ||
          (product.priceAuthority === ProductPriceAuthority.MANUAL && !entry.overrideManual)) {
        throw new PriceImportConflict('PRICE_IMPORT_PRODUCT_CHANGED');
      }
      const peers = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "Product" WHERE "lojaID" = ${lojaID} AND "retiredAt" IS NULL
          AND (btrim(sku) = ${entry.code} OR btrim(barcode) = ${entry.code})`;
      if (peers.length !== 1 || peers[0].id !== product.id) throw new PriceImportConflict('PRICE_IMPORT_IDENTITY_CHANGED');
      const after = validPair(entry.after);
      if (samePair(before, after) && product.priceAuthority === ProductPriceAuthority.ERP_SHEET &&
          product.publicationHoldReason === entry.afterHold) continue;
      const updated = await tx.product.update({ where: { id: product.id }, data: {
        price: new Prisma.Decimal(after.price), pixPrice: after.pixPrice === null ? null : new Prisma.Decimal(after.pixPrice),
        publicationHoldReason: entry.afterHold,
        priceAuthority: ProductPriceAuthority.ERP_SHEET, lastPriceAppliedAt: new Date(),
        catalogVersion: { increment: 1 },
      } });
      await tx.auditLog.create({ data: {
        action: 'SMB_CSV_PRICE_IMPORT', entity: 'Product', entityId: product.id, actorId,
        effectKey: `smb-price:${id}:${product.id}`, previousValue: before, newValue: after,
        metadata: { lojaID, smbId: entry.smbId, importId: id, fileHash: plan.fileHash,
          previousPublicationHold: entry.beforeHold, publicationHold: entry.afterHold,
          previousAuthority: product.priceAuthority, newAuthority: ProductPriceAuthority.ERP_SHEET,
          previousVersion: product.catalogVersion, newVersion: updated.catalogVersion },
      } });
      changed++;
    }
    const nextChunk = operation.nextChunk + 1;
    const status = nextChunk === operation.chunkCount ? 'COMPLETED' : 'RUNNING';
    await tx.priceImport.update({ where: { id }, data: {
      nextChunk, status, changed: { increment: changed },
    } });
    return { id, status, nextChunk, chunkCount: operation.chunkCount, changed: operation.changed + changed };
  }, { maxWait: 3000, timeout: 15000, isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof PriceImportConflict && error.message !== 'PRICE_IMPORT_NOT_FOUND') {
      await prisma.priceImport.updateMany({ where: { id, lojaID, actorId, status: 'RUNNING' },
        data: { status: error.message === 'PRICE_PLAN_EXPIRED' ? 'EXPIRED' : 'CONFLICT' } });
    }
    throw error;
  }
}
