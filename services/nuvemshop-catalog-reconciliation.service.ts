import prisma from '@/lib/prisma';
import { readNuvemshopCatalog, type CatalogReaderConfig, type CatalogReadResult } from '@/lib/integrations/nuvemshop-catalog-reader';

type Reader = (config: CatalogReaderConfig) => Promise<CatalogReadResult>;

export async function reconcileNuvemshopCatalogBatch(options: {
  lojaID: string; storeId: string; accessToken: string; userAgent: string;
  batchSize?: number; read?: Reader;
}) {
  const batchSize = options.batchSize ?? 20;
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 50) throw new Error('CATALOG_BATCH_INVALID');
  const loja = await prisma.loja.findUnique({ where: { id: options.lojaID }, select: { nuvemshopStoreId: true } });
  if (!loja || loja.nuvemshopStoreId !== options.storeId) throw new Error('NUVEMSHOP_TENANT_NOT_BOUND');
  const read = options.read ?? readNuvemshopCatalog;
  const catalog = await read({ apiVersion: 'v1', storeId: options.storeId, environment: 'configured',
    accessToken: options.accessToken, userAgent: options.userAgent, pageSize: 100, maxPages: 100, timeoutMs: 15000 });
  if (!catalog.scan.readComplete || catalog.purpose !== 'IDENTITY_REVIEW_ONLY' || catalog.canApply !== false) {
    throw new Error('CATALOG_SCAN_INCOMPLETE');
  }
  const ids = [...new Set(catalog.observations.map(item => item.productId))].sort();
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`catalog-cursor:${options.lojaID}`}, 0))::text AS locked`;
    const cursor = await tx.catalogReconciliationCursor.upsert({ where: { lojaID: options.lojaID },
      create: { lojaID: options.lojaID }, update: {} });
    const batch = ids.filter(id => !cursor.lastRemoteProductId || id > cursor.lastRemoteProductId).slice(0, batchSize);
    if (!batch.length) {
      await tx.catalogReconciliationCursor.update({ where: { lojaID: options.lojaID }, data: {
        lastRemoteProductId: null, completedCycles: { increment: 1 }, lastScanAt: new Date(),
      } });
      return { queued: 0, completedCycle: true, observed: ids.length, issues: catalog.issues.length };
    }
    for (const remoteProductId of batch) {
      const state = await tx.catalogSyncState.upsert({
        where: { lojaID_remoteProductId: { lojaID: options.lojaID, remoteProductId } },
        create: { lojaID: options.lojaID, remoteProductId, requestedGeneration: 1 },
        update: { requestedGeneration: { increment: 1 } },
      });
      const effectKey = `nuvemshop-product-ingest:${options.storeId}:${remoteProductId}:${state.requestedGeneration}`;
      await tx.commerceOutbox.create({ data: { effectKey, commandType: 'NUVEMSHOP_PRODUCT_INGEST',
        aggregateId: remoteProductId, payload: { schemaVersion: 1, storeId: options.storeId,
          productId: remoteProductId, event: 'product/updated', generation: state.requestedGeneration,
          receivedAt: new Date().toISOString(), source: 'CATALOG_RECONCILIATION' } } });
    }
    await tx.catalogReconciliationCursor.update({ where: { lojaID: options.lojaID }, data: {
      lastRemoteProductId: batch[batch.length - 1], lastScanAt: new Date(),
    } });
    return { queued: batch.length, completedCycle: false, observed: ids.length, issues: catalog.issues.length };
  }, { timeout: 15000 });
}
