import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { parseEnv } from 'node:util';
import { createServer } from 'vite';
import { SOURCE_ID, sourceUrl } from './sync-main-hml-freight-settings.mjs';
import { holdUnmatchedProductionProducts } from './lib/second-value-production-visibility.mjs';

// Staged release command. This file is never invoked by builds or cron.
// It requires a fresh reviewed plan, restored backup and maintenance evidence.
const flags = Object.fromEntries(process.argv.slice(2).map(arg => {
  const match = /^(--[a-z-]+)=(.+)$/.exec(arg);
  if (!match) throw new Error('PRODUCTION_RELEASE_ARGUMENTS_INVALID');
  return [match[1], match[2]];
}));
const required = ['--report', '--backup-id', '--actor-id', '--maintenance-evidence'];
if (process.argv.length !== 6 || Object.keys(flags).length !== 4 ||
    required.some(key => !flags[key]) || !/^[a-f0-9]{32}$/.test(flags['--backup-id'])) {
  throw new Error('PRODUCTION_RELEASE_ARGUMENTS_INVALID');
}
const fresh = (value, maxAgeMs) => {
  const at = Date.parse(value);
  return Number.isFinite(at) && at <= Date.now() + 60_000 && Date.now() - at <= maxAgeMs;
};
const report = JSON.parse(await fs.readFile(flags['--report'], 'utf8'));
const maintenance = JSON.parse(await fs.readFile(flags['--maintenance-evidence'], 'utf8'));
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
if (report.source !== 'production-read-only' || report.store?.id !== SOURCE_ID ||
    report.store?.slug !== 'continental-prototipo' || report.counts?.candidates !== 509 ||
    report.counts?.toHide !== 52 || report.counts?.unmatchedActiveProducts !== 13 ||
    !Array.isArray(report.candidates) || report.candidates.length !== 509 ||
    !fresh(report.capturedAt, 2 * 60 * 60 * 1000)) {
  throw new Error('PRODUCTION_RELEASE_REPORT_INVALID_OR_STALE');
}
if (maintenance.appMaintenanceMode !== true || maintenance.checkoutPaused !== true ||
    maintenance.oldWritersPaused !== true || maintenance.approvedCommit !== revision ||
    maintenance.productionDeploymentCommit !== revision || !maintenance.productionDeploymentId ||
    !fresh(maintenance.capturedAt, 30 * 60 * 1000)) {
  throw new Error('PRODUCTION_RELEASE_MAINTENANCE_NOT_VERIFIED');
}
if (!process.env.LOCALAPPDATA) throw new Error('PRODUCTION_RELEASE_BACKUP_REQUIRED');
const backupPath = path.join(process.env.LOCALAPPDATA, 'logic-audit-backups', flags['--backup-id'], 'evidence.json');
const backup = JSON.parse(await fs.readFile(backupPath, 'utf8'));
if (backup.runId !== flags['--backup-id'] || backup.state !== 'PASSED' ||
    backup.source !== 'pinned_production' || !backup.sourceReadOnly || backup.productionWrites ||
    !backup.restored || !backup.migrationAppliedOnClone || !backup.businessDataPreserved ||
    (backup.applicationSmoke?.cases ?? 0) < 7 ||
    backup.cloneCsvImport?.changed !== 509 || backup.cloneCsvImport?.csvHolds !== 52 ||
    backup.cloneCsvImport?.reviewHolds !== 13 ||
    !fresh(backup.finishedAt, 2 * 60 * 60 * 1000)) {
  throw new Error('PRODUCTION_RELEASE_BACKUP_INVALID_OR_STALE');
}
const csv = await fs.readFile('material/dados/CSV/segundo_valor/08.12.2026/produtos.csv');
if (createHash('sha256').update(csv).digest('hex') !== report.csvHash) throw new Error('PRODUCTION_RELEASE_CSV_CHANGED');
const env = parseEnv(await fs.readFile('.env', 'utf8'));
const url = sourceUrl(env.DIRECT_URL ?? env.DATABASE_URL);
process.env.DATABASE_URL = url;
process.env.DIRECT_URL = url;
process.env.NODE_ENV = 'production';
process.env.APP_MAINTENANCE_MODE = 'false'; // CLI only; Vercel remains in maintenance.
process.env.PRICE_IMPORT_SECRET = randomBytes(40).toString('hex');
delete process.env.PGOPTIONS;

let vite, prisma;
try {
  vite = await createServer({ configFile: false, server: { middlewareMode: true },
    appType: 'custom', resolve: { alias: { '@': path.resolve('.') } } });
  ({ default: prisma } = await vite.ssrLoadModule('/lib/prisma.ts'));
  const { previewSmbPrices } = await vite.ssrLoadModule('/lib/integrations/smb-price-sheet.ts');
  const { beginPriceImport, continuePriceImport } = await vite.ssrLoadModule('/services/smb-price-import.service.ts');
  const before = await prisma.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const stores = await tx.loja.findMany({ select: { id: true, slug: true }, take: 2 });
    if (stores.length !== 1 || stores[0].id !== SOURCE_ID || stores[0].slug !== 'continental-prototipo') {
      throw new Error('PRODUCTION_RELEASE_SCOPE_CHANGED');
    }
    const actor = await tx.user.findUnique({ where: { id: flags['--actor-id'] },
      select: { lojaID: true, role: true, status: true } });
    if (actor?.lojaID !== SOURCE_ID || actor.role !== 'ADMIN' || actor.status !== 'ACTIVE') {
      throw new Error('PRODUCTION_RELEASE_ACTOR_INVALID');
    }
    const [products, variants, orders, holds, sheet, imports] = await Promise.all([
      tx.product.count({ where: { lojaID: SOURCE_ID } }),
      tx.productVariants.count({ where: { product: { lojaID: SOURCE_ID } } }),
      tx.order.count({ where: { lojaID: SOURCE_ID } }),
      tx.product.count({ where: { lojaID: SOURCE_ID, publicationHoldReason: { not: null } } }),
      tx.product.count({ where: { lojaID: SOURCE_ID, priceAuthority: 'ERP_SHEET' } }),
      tx.priceImport.count({ where: { lojaID: SOURCE_ID } }),
    ]);
    const [hash] = await tx.$queryRaw`SELECT json_build_object(
      'products',(SELECT md5(coalesce(string_agg(id||':'||stock::text||':'||"inventoryVersion"::text||':'||"unavailableStock"::text,'' ORDER BY id),'')) FROM "Product" WHERE "lojaID"=${SOURCE_ID}),
      'variants',(SELECT md5(coalesce(string_agg(v.id||':'||v.stock::text||':'||v."inventoryVersion"::text||':'||v."unavailableStock"::text,'' ORDER BY v.id),'')) FROM "ProductVariants" v JOIN "Product" p ON p.id=v."ProductID" WHERE p."lojaID"=${SOURCE_ID}),
      'orders',(SELECT md5(coalesce(string_agg(id||':'||status::text||':'||total::text,'' ORDER BY id),'')) FROM "Order" WHERE "lojaID"=${SOURCE_ID})) AS fingerprint`;
    return { products, variants, orders, holds, sheet, imports, fingerprint: hash.fingerprint };
  }, { isolationLevel: 'RepeatableRead', timeout: 30000 });
  if (before.products !== report.counts.products || before.variants !== report.counts.variants ||
      before.orders !== report.counts.orders || before.holds !== 0 || before.sheet !== 0 || before.imports !== 0) {
    throw new Error('PRODUCTION_RELEASE_BASELINE_CHANGED');
  }
  const planned = await previewSmbPrices(csv, SOURCE_ID, flags['--actor-id']);
  if (planned.plan.entries.length !== 509 || planned.plan.excluded.length !== 69 ||
      planned.plan.entries.filter(row => row.afterHold === 'MISSING_SMB_SECOND_PRICE').length !== 52) {
    throw new Error('PRODUCTION_RELEASE_PLAN_CHANGED');
  }
  const expected = new Map(report.candidates.map(row => [row.productId, row]));
  for (const entry of planned.plan.entries) {
    const row = expected.get(entry.productId);
    if (!row || row.smbId !== entry.smbId || row.version !== entry.version ||
        row.before.price !== entry.before.price || row.before.pixPrice !== entry.before.pixPrice ||
        row.after.price !== entry.after.price || row.after.pixPrice !== entry.after.pixPrice) {
      throw new Error('PRODUCTION_RELEASE_PLAN_CHANGED');
    }
  }
  await holdUnmatchedProductionProducts(prisma, report, flags['--actor-id']);
  const held = await holdUnmatchedProductionProducts(prisma, report, flags['--actor-id'],
    { apply: true, backupVerified: true, maintenanceVerified: true });
  let progress = await beginPriceImport(planned.token, SOURCE_ID, flags['--actor-id']);
  console.log(JSON.stringify({ phase: 'IMPORT_STARTED', operationId: progress.id, heldForReview: held.count }));
  while (progress.status === 'RUNNING' && progress.nextChunk < progress.chunkCount) {
    progress = await continuePriceImport(progress.id, SOURCE_ID, flags['--actor-id']);
  }
  const after = await prisma.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const [products, variants, orders, csvHolds, reviewHolds, sheet] = await Promise.all([
      tx.product.count({ where: { lojaID: SOURCE_ID } }),
      tx.productVariants.count({ where: { product: { lojaID: SOURCE_ID } } }),
      tx.order.count({ where: { lojaID: SOURCE_ID } }),
      tx.product.count({ where: { lojaID: SOURCE_ID, publicationHoldReason: 'MISSING_SMB_SECOND_PRICE' } }),
      tx.product.count({ where: { lojaID: SOURCE_ID, publicationHoldReason: 'UNMATCHED_SMB_CSV_REVIEW' } }),
      tx.product.count({ where: { lojaID: SOURCE_ID, priceAuthority: 'ERP_SHEET' } }),
    ]);
    const [hash] = await tx.$queryRaw`SELECT json_build_object(
      'products',(SELECT md5(coalesce(string_agg(id||':'||stock::text||':'||"inventoryVersion"::text||':'||"unavailableStock"::text,'' ORDER BY id),'')) FROM "Product" WHERE "lojaID"=${SOURCE_ID}),
      'variants',(SELECT md5(coalesce(string_agg(v.id||':'||v.stock::text||':'||v."inventoryVersion"::text||':'||v."unavailableStock"::text,'' ORDER BY v.id),'')) FROM "ProductVariants" v JOIN "Product" p ON p.id=v."ProductID" WHERE p."lojaID"=${SOURCE_ID}),
      'orders',(SELECT md5(coalesce(string_agg(id||':'||status::text||':'||total::text,'' ORDER BY id),'')) FROM "Order" WHERE "lojaID"=${SOURCE_ID})) AS fingerprint`;
    return { products, variants, orders, csvHolds, reviewHolds, sheet, fingerprint: hash.fingerprint };
  }, { isolationLevel: 'RepeatableRead', timeout: 30000 });
  if (progress.status !== 'COMPLETED' || progress.changed !== 509 || after.csvHolds !== 52 ||
      after.reviewHolds !== 13 || after.sheet !== 509 || after.products !== before.products ||
      after.variants !== before.variants || after.orders !== before.orders ||
      JSON.stringify(after.fingerprint) !== JSON.stringify(before.fingerprint)) {
    throw new Error('PRODUCTION_RELEASE_POST_APPLY_MISMATCH');
  }
  console.log(JSON.stringify({ phase: 'APPLIED_AND_VERIFIED', operationId: progress.id,
    imported: progress.changed, hiddenMissingSecond: after.csvHolds, hiddenForReview: after.reviewHolds,
    stockAndOrdersPreserved: true }));
} catch (error) {
  const message = error instanceof Error ? error.message : '';
  console.error(/^[A-Z][A-Z0-9_]+$/.test(message) ? message : 'PRODUCTION_RELEASE_FAILED');
  process.exitCode = 1;
} finally {
  await prisma?.$disconnect();
  await vite?.close();
}
