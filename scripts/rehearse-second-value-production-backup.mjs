import fs from 'node:fs/promises';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { spawn } from 'node:child_process';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { createServer } from 'vite';
import { command, provisionPostgres } from './lib/disposable-postgres.mjs';
import { smokeRestoredApplication } from './lib/restored-application-smoke.mjs';
import { holdUnmatchedProductionProducts } from './lib/second-value-production-visibility.mjs';
import { SOURCE_ID, sourceUrl } from './sync-main-hml-freight-settings.mjs';

// Source: pinned production PostgreSQL, always read-only. Backup: encrypted
// under the current Windows user's private profile. Restore/migrate: Docker only.
if (process.platform !== 'win32' || process.argv.length > 3 ||
    (process.argv[2] && !process.argv[2].startsWith('--report='))) {
  throw new Error('WINDOWS_PRODUCTION_REHEARSAL_ONLY');
}
const reportPath = process.argv[2]?.slice('--report='.length) ||
  'artifacts/production-release/second-value-preview-2026-12-10.json';
const report = JSON.parse(await fs.readFile(reportPath, 'utf8'));
if (report.source !== 'production-read-only' || report.store?.id !== SOURCE_ID ||
    report.counts?.candidates !== 509 || report.counts?.toHide !== 52 ||
    report.counts?.unmatchedActiveProducts !== 13) throw new Error('PRODUCTION_REHEARSAL_REPORT_INVALID');

async function binary(file, args, { env = process.env, input, maximum = 128 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { env, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const chunks = [];
    const errors = [];
    let size = 0;
    child.stdout.on('data', chunk => {
      size += chunk.length;
      if (size > maximum) child.kill();
      else chunks.push(chunk);
    });
    child.stderr.on('data', chunk => { if (errors.reduce((sum, part) => sum + part.length, 0) < 65536) errors.push(chunk); });
    child.on('error', () => reject(new Error('PROCESS_START_FAILED')));
    child.on('close', async code => {
      if (code === 0 && size <= maximum) { resolve(Buffer.concat(chunks)); return; }
      try {
        await fs.writeFile(path.join(directory, `failure-${randomBytes(8).toString('hex')}.private.log`),
          Buffer.concat(errors).subarray(0, 65536), { flag: 'wx' });
      } catch { /* The public result remains generic. */ }
      reject(new Error('BACKUP_OR_RESTORE_PROCESS_FAILED'));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

const parsed = parseEnv(await fs.readFile('.env', 'utf8'));
const source = new URL(sourceUrl(parsed.DIRECT_URL ?? parsed.DATABASE_URL));
const sourceEnv = { ...process.env,
  PGHOST: source.hostname, PGPORT: source.port || '5432', PGDATABASE: decodeURIComponent(source.pathname.slice(1)),
  PGUSER: decodeURIComponent(source.username), PGPASSWORD: decodeURIComponent(source.password),
  PGSSLMODE: 'require', PGCONNECT_TIMEOUT: '15',
  PGOPTIONS: '-c default_transaction_read_only=on -c statement_timeout=120000',
  PGAPPNAME: 'second-value-production-readonly-backup',
};
const pass = ['PGHOST', 'PGPORT', 'PGDATABASE', 'PGUSER', 'PGPASSWORD', 'PGSSLMODE', 'PGCONNECT_TIMEOUT', 'PGOPTIONS', 'PGAPPNAME'];
const runId = randomBytes(16).toString('hex');
const parent = path.resolve(process.env.LOCALAPPDATA ?? '', 'logic-audit-backups');
if (!process.env.LOCALAPPDATA) throw new Error('PRIVATE_BACKUP_DIRECTORY_REQUIRED');
const directory = path.join(parent, runId);
if (path.dirname(directory) !== parent) throw new Error('PRIVATE_BACKUP_SCOPE_INVALID');
await fs.mkdir(directory, { recursive: true });
const sid = (await command('whoami', ['/user', '/fo', 'csv', '/nh'], { capture: true })).match(/S-1-5-[0-9-]+/)?.[0];
if (!sid) throw new Error('WINDOWS_IDENTITY_REQUIRED');
await command('icacls', [directory, '/inheritance:r', '/grant:r', `*${sid}:(OI)(CI)F`], { capture: true });

const evidence = { schemaVersion: 1, runId, startedAt: new Date().toISOString(),
  source: 'pinned_production', sourceReadOnly: true, backupLocation: directory,
  restoreTarget: 'disposable_postgres_18', productionWrites: false, state: 'RUNNING' };
let pg;
const key = randomBytes(32);
try {
  evidence.stage = 'protect_key';
  const protect = '$s=ConvertTo-SecureString ([Console]::In.ReadToEnd().Trim()) -AsPlainText -Force; [Console]::Write((ConvertFrom-SecureString $s))';
  const protectedKey = await binary('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', protect],
    { input: key.toString('hex'), maximum: 4096 });
  await fs.writeFile(path.join(directory, 'key.dpapi'), protectedKey, { flag: 'wx' });
  evidence.stage = 'read_only_dump';
  const dump = await binary('docker', ['run', '--rm', '-i', ...pass.flatMap(name => ['--env', name]),
    'postgres:18-alpine', 'pg_dump', '--format=custom', '--schema=public', '--no-owner', '--no-acl',
    '--no-comments', '--no-security-labels', '--lock-wait-timeout=15s'], { env: sourceEnv });
  try {
    evidence.backup = { bytes: dump.length, sha256: createHash('sha256').update(dump).digest('hex') };
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, nonce);
    const ciphertext = Buffer.concat([cipher.update(dump), cipher.final()]);
    const encrypted = Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]);
    await fs.writeFile(path.join(directory, 'production.dump.enc'), encrypted, { flag: 'wx' });
    const unprotect = '$s=ConvertTo-SecureString ([Console]::In.ReadToEnd().Trim()); $b=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); try {[Console]::Write([Runtime.InteropServices.Marshal]::PtrToStringBSTR($b))} finally {[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b)}';
    const savedKey = Buffer.from((await binary('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', unprotect],
      { input: await fs.readFile(path.join(directory, 'key.dpapi'), 'utf8'), maximum: 4096 })).toString().trim(), 'hex');
    let restoredDump;
    try {
      const saved = await fs.readFile(path.join(directory, 'production.dump.enc'));
      const decipher = createDecipheriv('aes-256-gcm', savedKey, saved.subarray(0, 12));
      decipher.setAuthTag(saved.subarray(12, 28));
      restoredDump = Buffer.concat([decipher.update(saved.subarray(28)), decipher.final()]);
      if (createHash('sha256').update(restoredDump).digest('hex') !== evidence.backup.sha256) {
        throw new Error('PRODUCTION_BACKUP_HASH_MISMATCH');
      }
    } finally { savedKey.fill(0); }
    evidence.stage = 'provision_clone';
    pg = await provisionPostgres({ majorVersion: 18 });
    if (!/^ecommerce_test_[a-f0-9]{32}$/.test(pg.database)) throw new Error('CLONE_IDENTITY_INVALID');
    const label = await command('docker', ['inspect', '--format', '{{index .Config.Labels "logic-audit.run-id"}}', pg.name], { capture: true });
    if (label !== pg.runId) throw new Error('CLONE_LABEL_INVALID');
    await pg.sql('DROP SCHEMA public;');
    evidence.stage = 'restore_clone';
    try {
      // Neon emits pg_attver column storage parameters that stock PostgreSQL
      // cannot parse. Strip only those generated ALTER statements on the clone.
      const sql = await binary('docker', ['run', '--rm', '-i', 'postgres:18-alpine',
        'pg_restore', '--no-owner', '--no-acl', '--file=-'],
      { input: restoredDump, maximum: 256 * 1024 * 1024 });
      const raw = sql.toString('utf8');
      const attver = /^ALTER TABLE (?:ONLY )?public\..* ALTER COLUMN .* SET \(pg_attver=\d+\);\r?\n/gm;
      evidence.neonStorageDirectivesRemoved = [...raw.matchAll(attver)].length;
      if (!evidence.neonStorageDirectivesRemoved) throw new Error('NEON_STORAGE_DIRECTIVES_NOT_FOUND');
      const normalized = raw.replace(attver, '');
      if (normalized.includes('SET (pg_attver=')) throw new Error('NEON_STORAGE_DIRECTIVES_REMAIN');
      evidence.stage = 'restore_sql';
      await binary('docker', ['exec', '-i', pg.name, 'psql', '-X', '-v', 'ON_ERROR_STOP=1',
        '--single-transaction', '-U', 'postgres', '-d', pg.database],
      { input: Buffer.from(normalized), maximum: 1024 * 1024 });
      sql.fill(0);
    } finally { restoredDump.fill(0); }
  } finally { dump.fill(0); }
  evidence.stage = 'grant_clone';
  await pg.sql('GRANT USAGE, CREATE ON SCHEMA public TO ecommerce_test;');
  const fingerprint = async () => {
    const output = await pg.sql(`SELECT json_build_object(
      'products',(SELECT count(*) FROM "Product"),
      'productHash',(SELECT md5(coalesce(string_agg(id||':'||price::text||':'||stock::text||':'||coalesce(sku,''),'' ORDER BY id),'')) FROM "Product"),
      'variants',(SELECT count(*) FROM "ProductVariants"),
      'variantHash',(SELECT md5(coalesce(string_agg(id||':'||stock::text,'' ORDER BY id),'')) FROM "ProductVariants"),
      'orders',(SELECT count(*) FROM "Order"),
      'orderHash',(SELECT md5(coalesce(string_agg(id||':'||status::text||':'||total::text,'' ORDER BY id),'')) FROM "Order"));`);
    return JSON.parse(output.split('\n').find(line => line.trim().startsWith('{')));
  };
  evidence.stage = 'fingerprint_before';
  const before = await fingerprint();
  if (Number(before.products) !== report.counts.products || Number(before.variants) !== report.counts.variants ||
      Number(before.orders) !== report.counts.orders) throw new Error('PRODUCTION_CLONE_COUNT_CHANGED');
  evidence.stage = 'change_clone_ownership';
  const assignCloneOwners = () => pg.sql(`DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT c.relname,c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind IN ('r','S') ORDER BY CASE WHEN c.relkind='r' THEN 0 ELSE 1 END LOOP
      EXECUTE format('ALTER %s public.%I OWNER TO ecommerce_test',
        CASE WHEN r.relkind='S' THEN 'SEQUENCE' ELSE 'TABLE' END,r.relname);
    END LOOP;
    FOR r IN SELECT t.typname FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace
      WHERE n.nspname='public' AND t.typtype='e' LOOP
      EXECUTE format('ALTER TYPE public.%I OWNER TO ecommerce_test',r.typname);
    END LOOP;
  END $$;`);
  await assignCloneOwners();
  if (process.env.SECOND_VALUE_DIAGNOSE_CLONE === '1') {
    evidence.stage = 'diagnose_legacy_migration_on_clone';
    try {
      await command('docker', ['exec', '-i', pg.name, 'psql', '-X', '-v', 'ON_ERROR_STOP=1',
        '-U', 'postgres', '-d', pg.database],
      { input: await fs.readFile('prisma/migrations/20261004000000_commerce_contracts_expansion/migration.sql'), capture: true });
    } catch (error) {
      evidence.cloneSqlError = String(error?.message ?? 'UNKNOWN').slice(-2500);
      throw new Error('CLONE_LEGACY_MIGRATION_SQL_FAILED');
    }
    throw new Error('CLONE_LEGACY_MIGRATION_SQL_SUCCEEDED');
  }
  evidence.stage = 'resolve_failed_migration_on_clone';
  const failed = await pg.sql(`SELECT count(*) FROM "_prisma_migrations"
    WHERE migration_name='20261004000000_commerce_contracts_expansion'
      AND finished_at IS NULL AND rolled_back_at IS NULL;`);
  if (!failed.split('\n').some(line => line.trim() === '1')) throw new Error('CLONE_FAILED_MIGRATION_CHANGED');
  const partial = await pg.sql(`SELECT (to_regclass('public."CommerceOutbox"') IS NOT NULL)::int
    + (EXISTS (SELECT 1 FROM pg_type WHERE typname='CommerceActorType'))::int;`);
  if (!partial.split('\n').some(line => line.trim() === '0')) throw new Error('CLONE_PARTIAL_MIGRATION_DETECTED');
  await command(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'resolve',
    '--rolled-back', '20261004000000_commerce_contracts_expansion'], { env: pg.env, capture: true });
  evidence.stage = 'reconcile_legacy_migration_on_clone';
  const original = await fs.readFile('prisma/migrations/20261004000000_commerce_contracts_expansion/migration.sql', 'utf8');
  let substitutions = 0;
  const reconciled = original.replace(/ADD COLUMN(\s+)("[A-Za-z][A-Za-z0-9]*")/g, (_match, spacing, identifier) => {
    substitutions++;
    return `ADD COLUMN IF NOT EXISTS${spacing}${identifier}`;
  });
  if (substitutions !== 21) throw new Error('LEGACY_MIGRATION_RECONCILIATION_CHANGED');
  try {
    await command('docker', ['exec', '-i', pg.name, 'psql', '-X', '-v', 'ON_ERROR_STOP=1',
      '-U', 'postgres', '-d', pg.database], { input: reconciled, capture: true });
  } catch (error) {
    evidence.reconciliationFailure = String(error?.message ?? 'UNKNOWN').slice(-2000);
    throw new Error('CLONE_LEGACY_RECONCILIATION_FAILED');
  }
  await assignCloneOwners();
  await command(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'resolve',
    '--applied', '20261004000000_commerce_contracts_expansion'], { env: pg.env, capture: true });
  evidence.stage = 'reconcile_tenant_migration_on_clone';
  const tenantOriginal = await fs.readFile('prisma/migrations/20261005000000_purchase_tenant_scope/migration.sql', 'utf8');
  const tenantReconciled = tenantOriginal.replaceAll('ADD COLUMN "lojaID" TEXT', 'ADD COLUMN IF NOT EXISTS "lojaID" TEXT');
  if (tenantOriginal === tenantReconciled || (tenantOriginal.match(/ADD COLUMN "lojaID" TEXT/g) ?? []).length !== 2) {
    throw new Error('TENANT_MIGRATION_RECONCILIATION_CHANGED');
  }
  try {
    await command('docker', ['exec', '-i', pg.name, 'psql', '-X', '-v', 'ON_ERROR_STOP=1',
      '-U', 'postgres', '-d', pg.database], { input: tenantReconciled, capture: true });
  } catch (error) {
    evidence.reconciliationFailure = String(error?.message ?? 'UNKNOWN').slice(-2000);
    throw new Error('CLONE_TENANT_RECONCILIATION_FAILED');
  }
  await command(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'resolve',
    '--applied', '20261005000000_purchase_tenant_scope'], { env: pg.env, capture: true });
  evidence.stage = 'reconcile_receipt_migration_on_clone';
  const receiptOriginal = await fs.readFile('prisma/migrations/20261005020000_order_command_receipts/migration.sql', 'utf8');
  const receiptReconciled = receiptOriginal.replaceAll('ADD COLUMN "commandContentHash"', 'ADD COLUMN IF NOT EXISTS "commandContentHash"')
    .replaceAll('ADD COLUMN "orderVersion"', 'ADD COLUMN IF NOT EXISTS "orderVersion"');
  if (receiptReconciled === receiptOriginal) throw new Error('RECEIPT_MIGRATION_RECONCILIATION_CHANGED');
  try {
    await command('docker', ['exec', '-i', pg.name, 'psql', '-X', '-v', 'ON_ERROR_STOP=1',
      '-U', 'postgres', '-d', pg.database], { input: receiptReconciled, capture: true });
  } catch (error) {
    evidence.reconciliationFailure = String(error?.message ?? 'UNKNOWN').slice(-2000);
    throw new Error('CLONE_RECEIPT_RECONCILIATION_FAILED');
  }
  await command(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'resolve',
    '--applied', '20261005020000_order_command_receipts'], { env: pg.env, capture: true });
  evidence.stage = 'reconcile_catalog_version_on_clone';
  const catalogOriginal = await fs.readFile('prisma/migrations/20261005030000_catalog_revision/migration.sql', 'utf8');
  const catalogReconciled = catalogOriginal.replace('ADD COLUMN "catalogVersion"', 'ADD COLUMN IF NOT EXISTS "catalogVersion"');
  if (catalogReconciled === catalogOriginal) throw new Error('CATALOG_MIGRATION_RECONCILIATION_CHANGED');
  try {
    await command('docker', ['exec', '-i', pg.name, 'psql', '-X', '-v', 'ON_ERROR_STOP=1',
      '-U', 'postgres', '-d', pg.database], { input: catalogReconciled, capture: true });
  } catch (error) {
    evidence.reconciliationFailure = String(error?.message ?? 'UNKNOWN').slice(-2000);
    throw new Error('CLONE_CATALOG_RECONCILIATION_FAILED');
  }
  await command(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'resolve',
    '--applied', '20261005030000_catalog_revision'], { env: pg.env, capture: true });
  evidence.stage = 'reconcile_loyalty_migration_on_clone';
  const loyaltyOriginal = await fs.readFile('prisma/migrations/20261005050000_loyalty_lot_accounting/migration.sql', 'utf8');
  const loyaltyMatches = loyaltyOriginal.match(/ADD COLUMN\s+"[A-Za-z][A-Za-z0-9]*"/g) ?? [];
  if (loyaltyMatches.length !== 9) throw new Error('LOYALTY_MIGRATION_RECONCILIATION_CHANGED');
  const loyaltyReconciled = loyaltyOriginal.replace(/ADD COLUMN(\s+)("[A-Za-z][A-Za-z0-9]*")/g,
    (_match, spacing, identifier) => `ADD COLUMN IF NOT EXISTS${spacing}${identifier}`);
  try {
    await command('docker', ['exec', '-i', pg.name, 'psql', '-X', '-v', 'ON_ERROR_STOP=1',
      '-U', 'postgres', '-d', pg.database], { input: `BEGIN;\n${loyaltyReconciled}\nCOMMIT;`, capture: true });
  } catch (error) {
    evidence.reconciliationFailure = String(error?.message ?? 'UNKNOWN').slice(-2000);
    throw new Error('CLONE_LOYALTY_RECONCILIATION_FAILED');
  }
  await command(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'resolve',
    '--applied', '20261005050000_loyalty_lot_accounting'], { env: pg.env, capture: true });
  evidence.stage = 'reconcile_freight_migration_on_clone';
  const freightOriginal = await fs.readFile('prisma/migrations/20261005070000_freight_authority/migration.sql', 'utf8');
  const freightColumns = freightOriginal.match(/ADD COLUMN\s+(?=["A-Za-z])/g) ?? [];
  if (freightColumns.length !== 7) throw new Error('FREIGHT_MIGRATION_RECONCILIATION_CHANGED');
  const freightReconciled = freightOriginal.replace(/ADD COLUMN(\s+)(?=["A-Za-z])/g, 'ADD COLUMN IF NOT EXISTS$1');
  try {
    await command('docker', ['exec', '-i', pg.name, 'psql', '-X', '-v', 'ON_ERROR_STOP=1',
      '-U', 'postgres', '-d', pg.database], { input: freightReconciled, capture: true });
  } catch (error) {
    evidence.reconciliationFailure = String(error?.message ?? 'UNKNOWN').slice(-2000);
    throw new Error('CLONE_FREIGHT_RECONCILIATION_FAILED');
  }
  await assignCloneOwners();
  await command(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'resolve',
    '--applied', '20261005070000_freight_authority'], { env: pg.env, capture: true });
  evidence.stage = 'reconcile_payment_plan_on_clone';
  const paymentOriginal = await fs.readFile('prisma/migrations/20261005080000_payment_plan_authority/migration.sql', 'utf8');
  const paymentColumns = paymentOriginal.match(/ADD COLUMN\s+(?=["A-Za-z])/g) ?? [];
  if (paymentColumns.length !== 9) throw new Error('PAYMENT_MIGRATION_RECONCILIATION_CHANGED');
  const paymentReconciled = paymentOriginal.replace(/ADD COLUMN(\s+)(?=["A-Za-z])/g, 'ADD COLUMN IF NOT EXISTS$1');
  try {
    await command('docker', ['exec', '-i', pg.name, 'psql', '-X', '-v', 'ON_ERROR_STOP=1',
      '-U', 'postgres', '-d', pg.database], { input: paymentReconciled, capture: true });
  } catch (error) {
    evidence.reconciliationFailure = String(error?.message ?? 'UNKNOWN').slice(-2000);
    throw new Error('CLONE_PAYMENT_RECONCILIATION_FAILED');
  }
  await command(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'resolve',
    '--applied', '20261005080000_payment_plan_authority'], { env: pg.env, capture: true });
  evidence.stage = 'reconcile_checkout_authority_on_clone';
  const checkoutOriginal = await fs.readFile('prisma/migrations/20261005090000_checkout_intent_authority/migration.sql', 'utf8');
  const checkoutColumns = checkoutOriginal.match(/ADD COLUMN\s+(?=["A-Za-z])/g) ?? [];
  if (checkoutColumns.length !== 3) throw new Error('CHECKOUT_MIGRATION_RECONCILIATION_CHANGED');
  const checkoutReconciled = checkoutOriginal.replace(/ADD COLUMN(\s+)(?=["A-Za-z])/g, 'ADD COLUMN IF NOT EXISTS$1');
  try {
    await command('docker', ['exec', '-i', pg.name, 'psql', '-X', '-v', 'ON_ERROR_STOP=1',
      '-U', 'postgres', '-d', pg.database], { input: `BEGIN;\n${checkoutReconciled}\nCOMMIT;`, capture: true });
  } catch (error) {
    evidence.reconciliationFailure = String(error?.message ?? 'UNKNOWN').slice(-2000);
    throw new Error('CLONE_CHECKOUT_RECONCILIATION_FAILED');
  }
  await assignCloneOwners();
  await command(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'resolve',
    '--applied', '20261005090000_checkout_intent_authority'], { env: pg.env, capture: true });
  const start = Date.now();
  evidence.stage = 'migrate_clone';
  try {
    await command(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], { env: pg.env, capture: true });
  } catch (error) {
    evidence.migrationFailure = String(error?.message ?? 'UNKNOWN').replaceAll(pg.env.DATABASE_URL, '[clone-database]').slice(-2000);
    const migration = [...evidence.migrationFailure.matchAll(/Applying migration `([0-9]{14}_[a-z0-9_]+)`/g)].at(-1)?.[1];
    if (migration) {
      try {
        await command('docker', ['exec', '-i', pg.name, 'psql', '-X', '-v', 'ON_ERROR_STOP=1',
          '-U', 'postgres', '-d', pg.database],
        { input: await fs.readFile(`prisma/migrations/${migration}/migration.sql`), capture: true });
      } catch (sqlError) { evidence.cloneSqlError = String(sqlError?.message ?? 'UNKNOWN').slice(-2500); }
    }
    try {
      const log = await pg.sql(`SELECT coalesce(logs,'') FROM "_prisma_migrations"
        WHERE migration_name='20261004000000_commerce_contracts_expansion' AND finished_at IS NULL
        ORDER BY started_at DESC LIMIT 1;`);
      evidence.cloneMigrationLog = log.slice(-3000);
    } catch { /* The command output above still records the failure. */ }
    throw new Error('PRODUCTION_CLONE_MIGRATION_FAILED');
  }
  evidence.migrationElapsedMs = Date.now() - start;
  const after = await fingerprint();
  if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error('PRODUCTION_CLONE_BUSINESS_DATA_CHANGED');
  const applied = await pg.sql(`SELECT count(*) FROM "_prisma_migrations"
    WHERE migration_name IN ('20261111120000_add_dual_prices_and_hero_fields',
      '20261208180000_product_price_authority_import',
      '20261208220000_product_publication_hold') AND finished_at IS NOT NULL;`);
  if (!applied.split('\n').some(line => line.trim() === '3')) throw new Error('PRICE_MIGRATIONS_NOT_APPLIED');
  evidence.stage = 'application_smoke_on_clone';
  const smoke = await smokeRestoredApplication(pg);
  evidence.applicationSmoke = { cases: smoke.cases?.length ?? 0, productionReady: smoke.productionReady };
  evidence.stage = 'csv_and_visibility_on_clone';
  await pg.sql('ALTER ROLE ecommerce_test SET default_transaction_read_only=off;');
  const csv = await fs.readFile('material/dados/CSV/segundo_valor/08.12.2026/produtos.csv');
  if (createHash('sha256').update(csv).digest('hex') !== report.csvHash) throw new Error('CLONE_CSV_HASH_CHANGED');
  const stockState = async () => (await pg.sql(`SELECT json_build_object(
    'products',(SELECT md5(coalesce(string_agg(id||':'||stock::text||':'||"inventoryVersion"::text||':'||"unavailableStock"::text,'' ORDER BY id),'')) FROM "Product"),
    'variants',(SELECT md5(coalesce(string_agg(id||':'||stock::text||':'||"inventoryVersion"::text||':'||"unavailableStock"::text,'' ORDER BY id),'')) FROM "ProductVariants"),
    'orders',(SELECT md5(coalesce(string_agg(id||':'||status::text||':'||total::text,'' ORDER BY id),'')) FROM "Order"));`))
    .split('\n').find(line => line.trim().startsWith('{'));
  const stockBefore = await stockState();
  for (const key of ['DATABASE_URL','DIRECT_URL','TEST_DATABASE_URL','TEST_RUN_ID']) process.env[key] = pg.env[key];
  process.env.NODE_ENV = 'test';
  process.env.APP_MAINTENANCE_MODE = 'false';
  process.env.PRICE_IMPORT_SECRET = randomBytes(40).toString('hex');
  let vite, prisma;
  try {
    vite = await createServer({ configFile: false, server: { middlewareMode: true },
      appType: 'custom', resolve: { alias: { '@': path.resolve('.') } } });
    ({ default: prisma } = await vite.ssrLoadModule('/lib/prisma.ts'));
    const { previewSmbPrices } = await vite.ssrLoadModule('/lib/integrations/smb-price-sheet.ts');
    const { beginPriceImport, continuePriceImport } = await vite.ssrLoadModule('/services/smb-price-import.service.ts');
    const actor = await prisma.user.findFirst({ where: { lojaID: SOURCE_ID, role: 'ADMIN', status: 'ACTIVE' },
      select: { id: true } });
    if (!actor) throw new Error('CLONE_ADMIN_REQUIRED');
    const planned = await previewSmbPrices(csv, SOURCE_ID, actor.id);
    if (planned.plan.entries.length !== 509 || planned.plan.excluded.length !== 69 ||
        planned.plan.entries.filter(entry => entry.afterHold === 'MISSING_SMB_SECOND_PRICE').length !== 52) {
      throw new Error('CLONE_PRICE_PREVIEW_CHANGED');
    }
    await holdUnmatchedProductionProducts(prisma, report, actor.id);
    const held = await holdUnmatchedProductionProducts(prisma, report, actor.id,
      { apply: true, backupVerified: true, maintenanceVerified: true });
    let progress = await beginPriceImport(planned.token, SOURCE_ID, actor.id);
    while (progress.status === 'RUNNING' && progress.nextChunk < progress.chunkCount) {
      progress = await continuePriceImport(progress.id, SOURCE_ID, actor.id);
    }
    const [csvHolds, reviewHolds, sheet, audits] = await Promise.all([
      prisma.product.count({ where: { lojaID: SOURCE_ID, publicationHoldReason: 'MISSING_SMB_SECOND_PRICE' } }),
      prisma.product.count({ where: { lojaID: SOURCE_ID, publicationHoldReason: 'UNMATCHED_SMB_CSV_REVIEW' } }),
      prisma.product.count({ where: { lojaID: SOURCE_ID, priceAuthority: 'ERP_SHEET' } }),
      prisma.auditLog.count({ where: { action: 'SMB_PRICE_PUBLICATION_HOLD' } }),
    ]);
    if (progress.status !== 'COMPLETED' || progress.changed !== 509 || held.count !== 13 ||
        csvHolds !== 52 || reviewHolds !== 13 || sheet !== 509 || audits !== 13) {
      throw new Error('CLONE_PRICE_IMPORT_MISMATCH');
    }
    evidence.cloneCsvImport = { changed: progress.changed, csvHolds, reviewHolds, auditHolds: audits };
  } finally {
    await prisma?.$disconnect();
    await vite?.close();
  }
  if (await stockState() !== stockBefore) throw new Error('CLONE_PRICE_IMPORT_CHANGED_STOCK_OR_ORDERS');
  evidence.restored = true;
  evidence.migrationAppliedOnClone = true;
  evidence.businessDataPreserved = true;
  evidence.counts = { products: before.products, variants: before.variants, orders: before.orders };
  evidence.state = 'PASSED';
} catch (error) {
  evidence.state = 'FAILED';
  evidence.error = /^[A-Z][A-Z0-9_]+$/.test(error.message) ? error.message : 'PRODUCTION_BACKUP_REHEARSAL_FAILED';
  process.exitCode = 1;
} finally {
  key.fill(0);
  if (pg) await pg.dispose();
  evidence.finishedAt = new Date().toISOString();
  await fs.writeFile(path.join(directory, 'evidence.json'), JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ state: evidence.state, backupLocation: directory,
    restored: evidence.restored ?? false, migrationAppliedOnClone: evidence.migrationAppliedOnClone ?? false,
    error: evidence.error ?? null }));
}
