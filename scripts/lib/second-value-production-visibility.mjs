import { Prisma } from '@prisma/client';
import { SOURCE_ID } from '../sync-main-hml-freight-settings.mjs';

const HOLD = 'UNMATCHED_SMB_CSV_REVIEW';

export async function holdUnmatchedProductionProducts(db, report, actorId,
  { apply = false, backupVerified = false, maintenanceVerified = false } = {}) {
  if (report?.source !== 'production-read-only' || report?.store?.id !== SOURCE_ID ||
      report?.store?.slug !== 'continental-prototipo' || report?.counts?.unmatchedActiveProducts !== 13 ||
      report?.unmatchedActiveProducts?.length !== 13 || !/^[a-f0-9]{64}$/.test(report.csvHash) ||
      new Set(report.unmatchedActiveProducts.map(row => row.id)).size !== 13) {
    throw new Error('PRODUCTION_HOLD_REPORT_INVALID');
  }
  if (apply && (!backupVerified || !maintenanceVerified)) throw new Error('PRODUCTION_HOLD_GATES_MISSING');
  return db.$transaction(async tx => {
    if (!apply) await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const stores = await tx.loja.findMany({ select: { id: true, slug: true }, take: 2 });
    if (stores.length !== 1 || stores[0].id !== SOURCE_ID || stores[0].slug !== 'continental-prototipo') {
      throw new Error('PRODUCTION_HOLD_SCOPE_MISMATCH');
    }
    const actor = await tx.user.findUnique({ where: { id: actorId },
      select: { lojaID: true, role: true, status: true } });
    if (actor?.lojaID !== SOURCE_ID || actor.role !== 'ADMIN' || actor.status !== 'ACTIVE') {
      throw new Error('PRODUCTION_HOLD_ACTOR_INVALID');
    }
    const expected = [...report.unmatchedActiveProducts].sort((a, b) => a.id.localeCompare(b.id));
    if (apply) for (const row of expected) await tx.$queryRaw`SELECT id FROM "Product" WHERE id=${row.id} FOR UPDATE`;
    const products = await tx.product.findMany({ where: { lojaID: SOURCE_ID, id: { in: expected.map(row => row.id) } },
      select: { id: true, sku: true, price: true, catalogVersion: true, retiredAt: true, publicationHoldReason: true } });
    if (products.length !== 13) throw new Error('PRODUCTION_HOLD_PRODUCTS_CHANGED');
    const byId = new Map(products.map(row => [row.id, row]));
    for (const row of expected) {
      const product = byId.get(row.id);
      if (!product || product.sku !== row.sku || product.price.toFixed(2) !== row.currentPrice ||
          product.catalogVersion !== row.version || product.retiredAt || product.publicationHoldReason !== null) {
        throw new Error('PRODUCTION_HOLD_PRODUCTS_CHANGED');
      }
    }
    if (!apply) return { status: 'READY', count: expected.length, reason: HOLD };
    for (const row of expected) {
      const product = byId.get(row.id);
      const updated = await tx.product.update({ where: { id: row.id }, data: {
        publicationHoldReason: HOLD, catalogVersion: { increment: 1 },
      }, select: { catalogVersion: true } });
      await tx.auditLog.create({ data: { action: 'SMB_PRICE_PUBLICATION_HOLD', entity: 'Product',
        entityId: row.id, actorId, effectKey: `smb-prod-review:${report.csvHash}:${row.id}`,
        previousValue: { price: row.currentPrice, hold: null, version: product.catalogVersion },
        newValue: { price: row.currentPrice, hold: HOLD, version: updated.catalogVersion },
        metadata: { lojaID: SOURCE_ID, csvHash: report.csvHash, source: 'PRODUCTION_CATALOG_REVIEW' },
      } });
    }
    return { status: 'APPLIED', count: expected.length, reason: HOLD };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30000 });
}
