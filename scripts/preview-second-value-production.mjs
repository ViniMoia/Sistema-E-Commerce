import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { parseEnv } from 'node:util';
import { PrismaClient } from '@prisma/client';
import { createServer } from 'vite';
import { SOURCE_ID, sourceUrl } from './sync-main-hml-freight-settings.mjs';

// Inventory only. Production is pinned and every database session is read-only.
if (process.argv.length !== 2) throw new Error('READ_ONLY_PREVIEW_ONLY');
const csvPath = 'material/dados/CSV/segundo_valor/08.12.2026/produtos.csv';
const bytes = await fs.readFile(csvPath);
const csvHash = createHash('sha256').update(bytes).digest('hex');
if (csvHash !== '95923c433f9de9f4bbd54294ab8032f2635effcb32e968118ee9110694b7c448') {
  throw new Error('CSV_HASH_CHANGED');
}
const env = parseEnv(await fs.readFile('.env', 'utf8'));
const url = sourceUrl(env.DIRECT_URL ?? env.DATABASE_URL);
process.env.PGOPTIONS = '-c default_transaction_read_only=on -c statement_timeout=30000';
const db = new PrismaClient({ datasources: { db: { url } }, log: [] });
let vite;
try {
  vite = await createServer({ configFile: false, server: { middlewareMode: true },
    appType: 'custom', resolve: { alias: { '@': path.resolve('.') } } });
  const { parseSmbCsv } = await vite.ssrLoadModule('/lib/integrations/smb-price-sheet.ts');
  const { smbPair } = await vite.ssrLoadModule('/lib/product-pricing.ts');
  const rows = parseSmbCsv(bytes);
  const state = await db.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const [scope] = await tx.$queryRawUnsafe("SELECT current_setting('transaction_read_only') AS read_only");
    if (scope?.read_only !== 'on') throw new Error('PRODUCTION_READ_ONLY_REQUIRED');
    const stores = await tx.$queryRawUnsafe('SELECT id,slug,"enablePix","enableCreditCard","enableBoleto" FROM public."Loja"');
    if (stores.length !== 1 || stores[0].id !== SOURCE_ID || stores[0].slug !== 'continental-prototipo') {
      throw new Error('PRODUCTION_SCOPE_MISMATCH');
    }
    const columns = new Set((await tx.$queryRawUnsafe("SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='Product'"))
      .map(row => row.column_name));
    for (const column of ['id', 'name', 'sku', 'price', 'catalogVersion', 'retiredAt', 'lojaID']) {
      if (!columns.has(column)) throw new Error('PRODUCTION_PRODUCT_SCHEMA_UNEXPECTED');
    }
    const optional = ['barcode', 'pixPrice', 'priceAuthority', 'publicationHoldReason'];
    const fields = optional.map(name => columns.has(name) ? `"${name}"` : `NULL AS "${name}"`).join(',');
    const products = await tx.$queryRawUnsafe(`SELECT id,name,sku,price,"catalogVersion","retiredAt",${fields} FROM public."Product" WHERE "lojaID"=$1`, SOURCE_ID);
    const [variantCount] = await tx.$queryRawUnsafe('SELECT count(*)::int AS n FROM public."ProductVariants" v JOIN public."Product" p ON p.id=v."ProductID" WHERE p."lojaID"=$1', SOURCE_ID);
    const [orderCount] = await tx.$queryRawUnsafe('SELECT count(*)::int AS n FROM public."Order" WHERE "lojaID"=$1', SOURCE_ID);
    const migrations = await tx.$queryRawUnsafe('SELECT migration_name,finished_at FROM public."_prisma_migrations" WHERE finished_at IS NOT NULL ORDER BY finished_at DESC LIMIT 4');
    return { store: stores[0], columns: Object.fromEntries(optional.map(name => [name, columns.has(name)])),
      products: products.map(product => ({ ...product, price: product.price.toFixed(2),
        pixPrice: product.pixPrice?.toFixed(2) ?? null })), variants: variantCount.n, orders: orderCount.n,
      migrations: migrations.map(row => row.migration_name) };
  }, { isolationLevel: 'RepeatableRead', timeout: 60000 });

  const active = state.products.filter(product => !product.retiredAt);
  const localByCode = new Map();
  for (const product of active) for (const code of new Set([product.sku?.trim(), product.barcode?.trim()].filter(Boolean))) {
    localByCode.set(code, [...(localByCode.get(code) ?? []), product]);
  }
  const sourceCodes = new Map();
  for (const row of rows) for (const code of [row.codigo_barras?.trim(), row.codigo_interno?.trim()]) {
    if (code) sourceCodes.set(code, (sourceCodes.get(code) ?? new Set()).add(row.id));
  }
  const reviewIds = new Set(['15101451', '15101467', '21552324', '21592055']);
  const used = new Set(), entries = [], excluded = [];
  for (const row of rows) {
    if (row.unid?.trim().toUpperCase() === 'SV' || row.controle_estoque?.trim() === '-1') {
      excluded.push({ smbId: row.id, reason: 'SERVICE' }); continue;
    }
    const after = smbPair(row.preco_venda, row.preco_venda_2);
    if (reviewIds.has(row.id)) { excluded.push({ smbId: row.id, reason: 'FIRST_LOAD_REVIEW' }); continue; }
    const codes = [row.codigo_barras?.trim(), row.codigo_interno?.trim()].filter(Boolean);
    if (codes.some(code => sourceCodes.get(code)?.size > 1)) {
      excluded.push({ smbId: row.id, reason: 'SOURCE_CODE_AMBIGUOUS' }); continue;
    }
    const matches = new Map(codes.flatMap(code => (localByCode.get(code) ?? []).map(product => [product.id, product])));
    if (matches.size !== 1) {
      excluded.push({ smbId: row.id, reason: matches.size ? 'LOCAL_CODE_AMBIGUOUS' : 'NOT_IN_CATALOG' }); continue;
    }
    const product = [...matches.values()][0];
    if (used.has(product.id)) { excluded.push({ smbId: row.id, reason: 'LOCAL_PRODUCT_REPEATED' }); continue; }
    used.add(product.id);
    if (product.priceAuthority === 'MANUAL') { excluded.push({ smbId: row.id, reason: 'MANUAL_PROTECTED' }); continue; }
    entries.push({ smbId: row.id, productId: product.id, productName: product.name,
      before: { price: product.price, pixPrice: product.pixPrice }, after,
      hide: row.preco_venda_2 === '0.00', version: product.catalogVersion });
  }
  const excludedByReason = Object.fromEntries([...new Set(excluded.map(row => row.reason))].sort()
    .map(reason => [reason, excluded.filter(row => row.reason === reason).length]));
  const report = { schemaVersion: 1, capturedAt: new Date().toISOString(), source: 'production-read-only',
    productionRevision: 'origin/main:ce9f6e8e271157b4e337a897915502cdb1f3626f', csvHash,
    store: state.store, schemaColumns: state.columns, latestMigrations: state.migrations,
    counts: { csvRows: rows.length, products: state.products.length, activeProducts: active.length,
      variants: state.variants, orders: state.orders, candidates: entries.length,
      dual: entries.filter(entry => entry.after.pixPrice !== null).length,
      single: entries.filter(entry => entry.after.pixPrice === null).length,
      toHide: entries.filter(entry => entry.hide).length,
      unmatchedActiveProducts: active.filter(product => !used.has(product.id)).length,
      excluded: excludedByReason },
    excluded, unmatchedActiveProducts: active.filter(product => !used.has(product.id))
      .map(product => ({ id: product.id, name: product.name, sku: product.sku,
        currentPrice: product.price, version: product.catalogVersion })),
    candidates: entries };
  const stamp = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    hourCycle: 'h23' }).format(new Date()).replace(/\D/g, '');
  const folder = path.join('artifacts', 'production-release');
  await fs.mkdir(folder, { recursive: true });
  const output = path.join(folder, `second-value-preview-${stamp}-${randomBytes(3).toString('hex')}.json`);
  await fs.writeFile(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ source: report.source, csvHash, counts: report.counts, schemaColumns: report.schemaColumns,
    latestMigrations: report.latestMigrations, output }));
} catch (error) {
  const message = error instanceof Error ? error.message : '';
  console.error(/^[A-Z][A-Z0-9_]+$/.test(message) ? message : 'PRODUCTION_PREVIEW_FAILED');
  process.exitCode = 1;
} finally {
  await db.$disconnect();
  await vite?.close();
}
