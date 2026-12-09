import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
import prisma, { verifyTestDatabase } from '@/lib/prisma';
import { createFixtureStore, cleanupFixtureStores } from '@/tests/setup/fixture-scope';
import { previewSmbPrices, parseSmbCsv } from '@/lib/integrations/smb-price-sheet';
import { beginPriceImport, continuePriceImport } from '@/services/smb-price-import.service';
import { getProducts, updateProduct } from '@/services/product.service';

const bytes = readFileSync('material/dados/CSV/segundo_valor/08.12.2026/produtos.csv');
const source = parseSmbCsv(bytes).find(row => row.id === '21255702')!;
let lojaID: string, actorId: string;

beforeAll(async () => {
  await verifyTestDatabase();
  vi.stubEnv('PRICE_IMPORT_SECRET', 'isolated-test-price-import-secret-32-bytes-minimum');
  lojaID = await createFixtureStore();
  actorId = (await prisma.user.create({ data: { lojaID, name: 'Admin', email: `${randomUUID()}@example.invalid`, password: '', role: 'ADMIN' } })).id;
});
afterAll(async () => {
  await prisma.priceImport.deleteMany({ where: { lojaID } });
  await cleanupFixtureStores();
  await prisma.$disconnect();
  vi.unstubAllEnvs();
});

describe('importação de condições SMB em PostgreSQL isolado', () => {
  it('faz prévia sem mutação, aplica uma vez e preserva a versão em replay', async () => {
    const product = await prisma.product.create({ data: { lojaID, userID: actorId, name: 'Produto SMB', description: 'Produto para teste isolado',
      imageUrl: '', barcode: source.codigo_barras.trim(), price: '89.99', stock: 5,
      productVariants: { create: { size: 'Único', color: 'Padrão', stock: 5 } } } });
    const preview = await previewSmbPrices(bytes, lojaID, actorId);
    expect(preview.plan.counts).toMatchObject({ total: 578, services: 8, dual: 512, single: 58, candidates: 1 });
    for (const smbId of ['15101451', '15101467', '21552324', '21592055']) {
      expect(preview.plan.excluded.some(item => item.smbId === smbId)).toBe(true);
    }
    expect(preview.plan.entries[0]).toMatchObject({ productId: product.id, after: { price: '97.99', pixPrice: '89.99' } });
    expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).price.toFixed(2)).toBe('89.99');
    const first = await beginPriceImport(preview.token, lojaID, actorId);
    expect(first).toMatchObject({ status: 'COMPLETED', changed: 1 });
    const replay = await continuePriceImport(first.id, lojaID, actorId);
    expect(replay).toMatchObject({ status: 'COMPLETED', changed: 1 });
    const applied = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    expect({ price: applied.price.toFixed(2), pixPrice: applied.pixPrice?.toFixed(2), authority: applied.priceAuthority, version: applied.catalogVersion })
      .toEqual({ price: '97.99', pixPrice: '89.99', authority: 'ERP_SHEET', version: product.catalogVersion + 1 });
    expect(await prisma.auditLog.count({ where: { effectKey: `smb-price:${first.id}:${product.id}` } })).toBe(1);
    const stale = await previewSmbPrices(bytes, lojaID, actorId);
    await updateProduct(product.id, { price: 99.99, pixPrice: 89.99, expectedCatalogVersion: applied.catalogVersion }, lojaID, actorId);
    await expect(beginPriceImport(stale.token, lojaID, actorId)).rejects.toThrow('PRICE_IMPORT_PRODUCT_CHANGED');
    const conflict = await prisma.priceImport.findUniqueOrThrow({ where: { id: stale.plan.operationId } });
    expect(conflict.status).toBe('CONFLICT');
    const manual = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    expect(manual.priceAuthority).toBe('MANUAL');
    expect((await previewSmbPrices(bytes, lojaID, actorId)).plan.excluded).toContainEqual({ smbId: source.id, code: 'MANUAL_PROTECTED' });
    const approved = await previewSmbPrices(bytes, lojaID, actorId, 'utf-8', [source.id]);
    expect(approved.plan.entries[0]).toMatchObject({ productId: product.id, overrideManual: true });
    await expect(beginPriceImport(`${approved.token[0] === 'a' ? 'b' : 'a'}${approved.token.slice(1)}`, lojaID, actorId))
      .rejects.toThrow('PRICE_PLAN_INVALID');
    expect(await beginPriceImport(approved.token, lojaID, actorId)).toMatchObject({ status: 'COMPLETED', changed: 1 });
    expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).priceAuthority).toBe('ERP_SHEET');
  });
  it('oculta produto sem segundo valor e republica apos CSV corrigido', async () => {
    const sourceMissing = parseSmbCsv(bytes).find(row => row.id === '14962695')!;
    const product = await prisma.product.create({ data: { lojaID, userID: actorId,
      name: 'Aguardando segundo valor', description: 'Teste isolado', imageUrl: '',
      barcode: sourceMissing.codigo_barras, price: '159.99', stock: 2,
      productVariants: { create: { size: 'Único', color: 'Padrão', stock: 2 } } } });
    const first = await previewSmbPrices(bytes, lojaID, actorId);
    expect(first.plan.entries.find(entry => entry.productId === product.id)?.afterHold).toBe('MISSING_SMB_SECOND_PRICE');
    await beginPriceImport(first.token, lojaID, actorId);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).publicationHoldReason).toBe('MISSING_SMB_SECOND_PRICE');
    expect((await getProducts({ lojaId: lojaID, all: true })).some(item => item.id === product.id)).toBe(false);
    const updatedCsv = Buffer.from(bytes.toString('utf8').replace(
      /^(14962695;[^\n]*?;159\.99;)0\.00;/m, (_, prefix: string) => `${prefix}169.99;`));
    const second = await previewSmbPrices(updatedCsv, lojaID, actorId);
    expect(second.plan.entries.find(entry => entry.productId === product.id)?.afterHold).toBeNull();
    await beginPriceImport(second.token, lojaID, actorId);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).publicationHoldReason).toBeNull();
    expect((await getProducts({ lojaId: lojaID, all: true })).some(item => item.id === product.id)).toBe(true);
  });
});
