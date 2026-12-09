import fs from 'node:fs/promises';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { spawn } from 'node:child_process';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { command, provisionPostgres } from './lib/disposable-postgres.mjs';
import { targetUrl } from './import-jt-homologation.mjs';

// Source: pinned homologation PostgreSQL, always read-only. Backup: encrypted
// under the current Windows user's private profile. Restore/migrate: Docker only.
if (process.platform !== 'win32' || process.argv.length !== 2) throw new Error('WINDOWS_HML_REHEARSAL_ONLY');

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

const parsed = parseEnv(await fs.readFile('.env.homologacao', 'utf8'));
const source = new URL(targetUrl(parsed.DATABASE_URL_UNPOOLED));
const sourceEnv = { ...process.env,
  PGHOST: source.hostname, PGPORT: source.port || '5432', PGDATABASE: decodeURIComponent(source.pathname.slice(1)),
  PGUSER: decodeURIComponent(source.username), PGPASSWORD: decodeURIComponent(source.password),
  PGSSLMODE: 'require', PGCONNECT_TIMEOUT: '15',
  PGOPTIONS: '-c default_transaction_read_only=on -c statement_timeout=120000',
  PGAPPNAME: 'second-value-hml-readonly-backup',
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
  source: 'pinned_homologation', sourceReadOnly: true, backupLocation: directory,
  restoreTarget: 'disposable_postgres_18', homologationWrites: false, state: 'RUNNING' };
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
    await fs.writeFile(path.join(directory, 'homologation.dump.enc'), encrypted, { flag: 'wx' });
    const unprotect = '$s=ConvertTo-SecureString ([Console]::In.ReadToEnd().Trim()); $b=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); try {[Console]::Write([Runtime.InteropServices.Marshal]::PtrToStringBSTR($b))} finally {[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b)}';
    const savedKey = Buffer.from((await binary('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', unprotect],
      { input: await fs.readFile(path.join(directory, 'key.dpapi'), 'utf8'), maximum: 4096 })).toString().trim(), 'hex');
    let restoredDump;
    try {
      const saved = await fs.readFile(path.join(directory, 'homologation.dump.enc'));
      const decipher = createDecipheriv('aes-256-gcm', savedKey, saved.subarray(0, 12));
      decipher.setAuthTag(saved.subarray(12, 28));
      restoredDump = Buffer.concat([decipher.update(saved.subarray(28)), decipher.final()]);
      if (createHash('sha256').update(restoredDump).digest('hex') !== evidence.backup.sha256) {
        throw new Error('HML_BACKUP_HASH_MISMATCH');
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
      await binary('docker', ['exec', '-i', pg.name, 'psql', '-X', '-v', 'ON_ERROR_STOP=1',
        '--single-transaction', '-U', 'postgres', '-d', pg.database],
      { input: Buffer.from(normalized), maximum: 1024 * 1024 });
      sql.fill(0);
    } finally { restoredDump.fill(0); }
  } finally { dump.fill(0); }
  await pg.sql('GRANT USAGE, CREATE ON SCHEMA public TO ecommerce_test;');
  const fingerprint = async () => {
    const output = await pg.sql(`SELECT json_build_object(
      'products',(SELECT count(*) FROM "Product"),
      'productHash',(SELECT md5(coalesce(string_agg(md5((to_jsonb(p)-ARRAY['priceAuthority','barcode','lastPriceAppliedAt','lastRemotePriceCheckedAt','publicationHoldReason'])::text),'' ORDER BY p.id),'')) FROM "Product" p),
      'variants',(SELECT count(*) FROM "ProductVariants"),
      'variantHash',(SELECT md5(coalesce(string_agg(md5(to_jsonb(v)::text),'' ORDER BY v.id),'')) FROM "ProductVariants" v),
      'orders',(SELECT count(*) FROM "Order"),
      'outbox',(SELECT count(*) FROM "CommerceOutbox"),
      'inbox',(SELECT count(*) FROM "PaymentInbox"));`);
    return JSON.parse(output.split('\n').find(line => line.trim().startsWith('{')));
  };
  const before = await fingerprint();
  if (Number(before.products) !== 521) throw new Error('HML_CLONE_COUNT_CHANGED');
  await pg.sql(`DO $$ DECLARE r record; BEGIN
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
  const start = Date.now();
  evidence.stage = 'migrate_clone';
  await command(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], { env: pg.env, capture: true });
  evidence.migrationElapsedMs = Date.now() - start;
  const after = await fingerprint();
  if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error('HML_CLONE_BUSINESS_DATA_CHANGED');
  const applied = await pg.sql(`SELECT count(*) FROM "_prisma_migrations"
    WHERE migration_name IN ('20261208180000_product_price_authority_import',
      '20261208220000_product_publication_hold') AND finished_at IS NOT NULL;`);
  if (!applied.split('\n').some(line => line.trim() === '2')) throw new Error('PRICE_MIGRATIONS_NOT_APPLIED');
  evidence.restored = true;
  evidence.migrationAppliedOnClone = true;
  evidence.businessDataPreserved = true;
  evidence.counts = { products: before.products, variants: before.variants, orders: before.orders };
  evidence.state = 'PASSED';
} catch (error) {
  evidence.state = 'FAILED';
  evidence.error = /^[A-Z][A-Z0-9_]+$/.test(error.message) ? error.message : 'HML_BACKUP_REHEARSAL_FAILED';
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
