import { createHmac } from 'node:crypto';
import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
import prisma, { verifyTestDatabase } from '@/lib/prisma';
import { createFixtureStore, cleanupFixtureStores } from '@/tests/setup/fixture-scope';
import { receiveNuvemshopWebhook } from '@/lib/integrations/nuvemshop-webhook';
import { claimWork } from '@/services/payment/durable-work.service';
import { reconcileNuvemshopCatalogBatch } from '@/services/nuvemshop-catalog-reconciliation.service';
import type { CatalogReadResult } from '@/lib/integrations/nuvemshop-catalog-reader';
import { ingestProductFromNuvemshop } from '@/lib/integrations/nuvemshop-product-ingestion';
import { randomUUID } from 'node:crypto';

let lojaID: string;
const storeId = '8179726';
const secret = 'local-isolated-nuvemshop-webhook-secret';
beforeAll(async () => {
  await verifyTestDatabase();
  lojaID = await createFixtureStore();
  await prisma.loja.update({ where: { id: lojaID }, data: { nuvemshopStoreId: storeId } });
  vi.stubEnv('NUVEMSHOP_STORE_ID', storeId);
  vi.stubEnv('NUVEMSHOP_ACCESS_TOKEN', 'isolated-test-token');
});
afterAll(async () => {
  await prisma.commerceOutbox.deleteMany({ where: { commandType: 'NUVEMSHOP_PRODUCT_INGEST' } });
  await prisma.paymentWebhookEvent.deleteMany({ where: { provider: `NUVEMSHOP:${storeId}` } });
  await cleanupFixtureStores();
  await prisma.$disconnect();
  vi.unstubAllEnvs();
});

describe('fila exclusiva do catálogo', () => {
  it('repetição assinada solicita nova geração sem ser reclamada pelo executor financeiro', async () => {
    const rawBody = JSON.stringify({ store_id: storeId, event: 'product/updated', id: '998877' });
    const signature = createHmac('sha256', secret).update(rawBody).digest('hex');
    const first = await receiveNuvemshopWebhook({ rawBody, signature, secret, expectedStoreId: storeId });
    const second = await receiveNuvemshopWebhook({ rawBody, signature, secret, expectedStoreId: storeId });
    expect(first.isDuplicate).toBe(false);
    expect(second.isDuplicate).toBe(true);
    const state = await prisma.catalogSyncState.findUniqueOrThrow({ where: { lojaID_remoteProductId: { lojaID, remoteProductId: '998877' } } });
    expect(state.requestedGeneration).toBe(2);
    expect((await claimWork('CommerceOutbox', 10, 'payment')).ids).toHaveLength(0);
    expect((await claimWork('CommerceOutbox', 10, 'catalog', storeId)).ids).toHaveLength(2);
  });
  it('cursor avança em itens estáveis e completa um ciclo sem apagar trabalho anterior', async () => {
    const observations = ['666001', '666002'].map(productId => ({ productId, published: true,
      visibility: 'visible' as const, providerUpdatedAt: '2026-12-08T00:00:00Z', variants: [] }));
    const read = async (): Promise<CatalogReadResult> => ({ purpose: 'IDENTITY_REVIEW_ONLY', canApply: false,
      remote: { environment: 'configured', storeId, products: [] }, issues: [], observations,
      scan: { pages: 1, productCount: 2, requestCount: 2, startedAt: '', completedAt: '',
        readComplete: true, translationComplete: true, atomicSnapshot: false } });
    const options = { lojaID, storeId, accessToken: 'test', userAgent: 'test', batchSize: 1, read };
    expect(await reconcileNuvemshopCatalogBatch(options)).toMatchObject({ queued: 1, completedCycle: false });
    expect(await reconcileNuvemshopCatalogBatch(options)).toMatchObject({ queued: 1, completedCycle: false });
    expect(await reconcileNuvemshopCatalogBatch(options)).toMatchObject({ queued: 0, completedCycle: true });
    expect((await prisma.catalogReconciliationCursor.findUniqueOrThrow({ where: { lojaID } })).completedCycles).toBe(1);
    expect(await prisma.catalogSyncState.count({ where: { lojaID, remoteProductId: { in: ['666001', '666002'] } } })).toBe(2);
  });
  it('resposta antiga não altera o par importado e leitura atual apenas registra divergência', async () => {
    const admin = await prisma.user.create({ data: { lojaID, name: 'Admin', email: `${randomUUID()}@example.invalid`, password: '', role: 'ADMIN' } });
    const product = await prisma.product.create({ data: { lojaID, userID: admin.id, name: 'Produto protegido', description: 'Produto SMB',
      imageUrl: '', price: '97.99', pixPrice: '89.99', priceAuthority: 'ERP_SHEET', stock: 5,
      nuvemshopProductId: '998877', productVariants: { create: { size: 'Único', color: 'Padrão', stock: 5, nuvemshopVariantId: '998878' } } } });
    const caller = { getProduct: vi.fn(async () => ({ success: true, data: { id: '998877', name: 'Produto protegido',
      price: '92.00', variants: [{ id: '998878', price: '92.00', stock: 5 }] } })) };
    expect(await ingestProductFromNuvemshop({ storeId, productId: '998877', event: 'product/updated', generation: 1 }, { caller }))
      .toMatchObject({ status: 'SKIPPED', reason: 'CATALOG_GENERATION_STALE' });
    expect(await ingestProductFromNuvemshop({ storeId, productId: '998877', event: 'product/updated', generation: 2 }, { caller }))
      .toMatchObject({ status: 'UPDATED' });
    const current = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    expect([current.price.toFixed(2), current.pixPrice?.toFixed(2), current.priceAuthority]).toEqual(['97.99', '89.99', 'ERP_SHEET']);
    expect((await prisma.catalogSyncState.findUniqueOrThrow({ where: { lojaID_remoteProductId: { lojaID, remoteProductId: '998877' } } })).lastErrorCode)
      .toBe('REMOTE_PRICE_DIVERGENCE');
  });
});
