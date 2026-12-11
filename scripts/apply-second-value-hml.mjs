import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { parseEnv } from 'node:util';
import { createServer } from 'vite';
import { targetUrl, STORE_ID } from './import-jt-homologation.mjs';

// One-time, pinned HML import for the 2026-12-08 SMB CSV. The baseline and
// backup checks deliberately prevent replay against a changed database.
const apply = process.argv[2] === '--apply';
if (process.argv.length !== (apply ? 3 : 2)) throw new Error('INVALID_ARGUMENTS');
const csvPath = 'material/dados/CSV/segundo_valor/08.12.2026/produtos.csv';
const expectedHash = '95923c433f9de9f4bbd54294ab8032f2635effcb32e968118ee9110694b7c448';
const backupRunId = 'f7c7160747eaa49479926394e5d7b203';
const source = parseEnv(await fs.readFile('.env.homologacao', 'utf8'));
const target = targetUrl(source.DATABASE_URL_UNPOOLED);
const bytes = await fs.readFile(csvPath);
if (createHash('sha256').update(bytes).digest('hex') !== expectedHash) throw new Error('CSV_HASH_CHANGED');
if (!process.env.LOCALAPPDATA) throw new Error('PRIVATE_BACKUP_DIRECTORY_REQUIRED');
const backupPath = path.join(process.env.LOCALAPPDATA, 'logic-audit-backups', backupRunId, 'evidence.json');
const backup = JSON.parse(await fs.readFile(backupPath, 'utf8'));
if (backup.runId !== backupRunId || backup.state !== 'PASSED' || !backup.sourceReadOnly ||
    !backup.restored || !backup.migrationAppliedOnClone || !backup.businessDataPreserved ||
    backup.homologationWrites || Date.now() - Date.parse(backup.finishedAt) > 2 * 60 * 60 * 1000) {
  throw new Error('HML_BACKUP_NOT_FRESH_OR_RESTORED');
}

// Only this process sees the HML URL. Vercel remains in maintenance; no route or
// worker is enabled. The normal signed import service owns all product writes.
process.env.DATABASE_URL = target;
process.env.DIRECT_URL = target;
process.env.APP_MAINTENANCE_MODE = 'false';
process.env.PRICE_IMPORT_SECRET = randomBytes(40).toString('hex');
process.env.NODE_ENV = 'production';
if (!apply) process.env.PGOPTIONS = '-c default_transaction_read_only=on';

const vite = await createServer({ configFile: false, server: { middlewareMode: true },
  appType: 'custom', resolve: { alias: { '@': path.resolve('.') } } });
let prisma;
try {
  ({ default: prisma } = await vite.ssrLoadModule('/lib/prisma.ts'));
  const { previewSmbPrices } = await vite.ssrLoadModule('/lib/integrations/smb-price-sheet.ts');
  const { beginPriceImport, continuePriceImport } = await vite.ssrLoadModule('/services/smb-price-import.service.ts');
  const snapshot = async () => prisma.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const stores = await tx.loja.findMany({ select: { id: true, slug: true }, take: 2 });
    if (stores.length !== 1 || stores[0].id !== STORE_ID || stores[0].slug !== 'continental-homologacao') {
      throw new Error('HML_STORE_SCOPE_MISMATCH');
    }
    const owner = await tx.product.findUnique({ where: { id: 'a26fdbc1-d8c3-4173-b114-f759654b9ca4' },
      select: { lojaID: true, userID: true, user: { select: { role: true, status: true } } } });
    if (!owner || owner.lojaID !== STORE_ID || owner.user.role !== 'ADMIN' || owner.user.status !== 'ACTIVE') {
      throw new Error('HML_ADMIN_SCOPE_MISMATCH');
    }
    const [products, variants, orders, holds, sheet, imports] = await Promise.all([
      tx.product.count({ where: { lojaID: STORE_ID } }), tx.productVariants.count({ where: { product: { lojaID: STORE_ID } } }),
      tx.order.count({ where: { lojaID: STORE_ID } }),
      tx.product.count({ where: { lojaID: STORE_ID, publicationHoldReason: { not: null } } }),
      tx.product.count({ where: { lojaID: STORE_ID, priceAuthority: 'ERP_SHEET' } }),
      tx.priceImport.count({ where: { lojaID: STORE_ID } }),
    ]);
    const stock = await tx.$queryRaw`SELECT md5(coalesce(string_agg(id || ':' || stock::text || ':' || "inventoryVersion"::text,
      ',' ORDER BY id), '')) AS hash FROM "Product" WHERE "lojaID" = ${STORE_ID}`;
    const variantStock = await tx.$queryRaw`SELECT md5(coalesce(string_agg(v.id || ':' || v.stock::text || ':' || v."inventoryVersion"::text,
      ',' ORDER BY v.id), '')) AS hash FROM "ProductVariants" v JOIN "Product" p ON p.id=v."ProductID" WHERE p."lojaID" = ${STORE_ID}`;
    return { actorId: owner.userID, products, variants, orders, holds, sheet, imports,
      stockHash: stock[0].hash, variantStockHash: variantStock[0].hash };
  }, { timeout: 20000 });
  const before = await snapshot();
  if (before.products !== 521 || before.variants !== 522 || before.orders !== 13 ||
      before.holds !== 0 || before.sheet !== 0 || before.imports !== 0) throw new Error('HML_BASELINE_CHANGED');
  const preview = await previewSmbPrices(bytes, STORE_ID, before.actorId);
  const excluded = Object.fromEntries([...new Set(preview.plan.excluded.map(row => row.code))]
    .map(code => [code, preview.plan.excluded.filter(row => row.code === code).length]));
  const hold = preview.plan.entries.filter(row => row.afterHold === 'MISSING_SMB_SECOND_PRICE').length;
  if (preview.plan.entries.length !== 509 || hold !== 52 || preview.plan.excluded.length !== 69 ||
      excluded.FIRST_LOAD_REVIEW !== 4 || excluded.NOT_IN_CATALOG !== 57 || excluded.SERVICE !== 8) {
    throw new Error('HML_PREVIEW_CHANGED');
  }
  console.log(JSON.stringify({ phase: 'PREVIEW', csvHash: expectedHash, products: before.products,
    candidates: preview.plan.entries.length, toHide: hold, excluded, sourceReadOnly: !apply }));
  if (apply) {
    let progress = await beginPriceImport(preview.token, STORE_ID, before.actorId);
    while (progress.status === 'RUNNING' && progress.nextChunk < progress.chunkCount) {
      progress = await continuePriceImport(progress.id, STORE_ID, before.actorId);
    }
    if (progress.status !== 'COMPLETED' || progress.changed !== 509) throw new Error('HML_IMPORT_INCOMPLETE');
    const after = await snapshot();
    if (after.products !== before.products || after.variants !== before.variants || after.orders !== before.orders ||
        after.stockHash !== before.stockHash || after.variantStockHash !== before.variantStockHash ||
        after.holds !== 52 || after.sheet !== 509) throw new Error('HML_POST_APPLY_MISMATCH');
    console.log(JSON.stringify({ phase: 'APPLIED', operationId: progress.id, changed: progress.changed,
      hidden: after.holds, products: after.products, orders: after.orders, stockPreserved: true }));
  }
} catch (error) {
  const message = error instanceof Error ? error.message : 'HML_IMPORT_FAILED';
  console.error(/^[A-Z][A-Z0-9_]+$/.test(message) ? message : 'HML_IMPORT_FAILED');
  process.exitCode = 1;
} finally {
  await prisma?.$disconnect();
  await vite.close();
}
