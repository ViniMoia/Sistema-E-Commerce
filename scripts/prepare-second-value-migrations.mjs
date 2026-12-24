import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { reconciliationSpecs, reconcileMigration, sqlHash } from './lib/second-value-migration-plan.mjs';

// Offline artifact generation only. No .env, Prisma client or SQL executor.
if (process.argv.length !== 2) throw new Error('OFFLINE_PLAN_ONLY_NO_ARGUMENTS');
const revision = ref => execFileSync('git', ['rev-parse', '--verify', ref], { encoding: 'utf8', windowsHide: true }).trim();
const all = (await fs.readdir('prisma/migrations')).filter(name => /^\d{14}_/.test(name)).sort();
const entries = await Promise.all(reconciliationSpecs.map(async spec => {
  const source = await fs.readFile(`prisma/migrations/${spec.name}/migration.sql`, 'utf8');
  const sql = reconcileMigration(spec.name, source);
  return { spec, sql, file: `${spec.name}.sql` };
}));
const directory = path.join('artifacts', 'production-release', `migration-plan-${Date.now()}`);
await fs.mkdir(directory, { recursive: true });
const manifest = {
  schemaVersion: 1, state: 'OFFLINE_REVIEW_ONLY', generatedAt: new Date().toISOString(),
  workingRevision: revision('HEAD'), observedMainRevision: revision('origin/main'),
  observedCandidateRevision: revision('origin/segundo_valor_smb'),
  productionWrites: false, productionReady: false, cloneValidated: false,
  warning: 'Requires fresh schema comparison, backup restore, clone rehearsal and authorized maintenance window. IF NOT EXISTS does not validate existing definitions.',
  migrations: entries.map(({ spec, sql, file }) => ({ ...spec, file, sqlSha256: sqlHash(sql) })),
};
const inventory = `-- Capture privately before schema work and again after deploy, BEFORE price import.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '30s';
SELECT current_database(), current_setting('transaction_read_only') AS read_only;
SELECT migration_name, started_at, finished_at, rolled_back_at
FROM public."_prisma_migrations" ORDER BY started_at;
SELECT table_name, column_name, udt_name, is_nullable, column_default,
       character_maximum_length, numeric_precision, numeric_scale, datetime_precision
FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name, ordinal_position;
SELECT c.relname, con.conname, con.convalidated, pg_get_constraintdef(con.oid) AS definition
FROM pg_constraint con JOIN pg_class c ON c.oid=con.conrelid
JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' ORDER BY c.relname, con.conname;
SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname='public' ORDER BY tablename,indexname;
SELECT event_object_table, trigger_name, action_statement FROM information_schema.triggers
WHERE trigger_schema='public' ORDER BY event_object_table,trigger_name;
SELECT 'Product' AS entity,count(*) AS count,
 md5(coalesce(string_agg(id||':'||price::text||':'||stock::text||':'||coalesce(sku,''),'' ORDER BY id),'')) AS fingerprint FROM "Product"
UNION ALL SELECT 'ProductVariants',count(*),md5(coalesce(string_agg(id||':'||stock::text,'' ORDER BY id),'')) FROM "ProductVariants"
UNION ALL SELECT 'Order',count(*),md5(coalesce(string_agg(id||':'||status::text||':'||total::text,'' ORDER BY id),'')) FROM "Order";
SELECT (SELECT count(*) FROM "Cart" WHERE "lojaID" IS NULL) AS cart_null_store,
 (SELECT count(*) FROM "CartItem" WHERE "lojaID" IS NULL) AS cart_item_null_store;
COMMIT;
`;
const postflight = `-- Every result below must be empty. This is NOT a complete schema equivalence check.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '30s';
WITH expected(name) AS (VALUES ${all.map(name => `('${name}')`).join(',\n')})
SELECT name AS missing_migration FROM expected e WHERE NOT EXISTS (
 SELECT 1 FROM public."_prisma_migrations" m WHERE m.migration_name=e.name
 AND m.finished_at IS NOT NULL AND m.rolled_back_at IS NULL);
SELECT migration_name AS unresolved_failure FROM public."_prisma_migrations"
WHERE finished_at IS NULL AND rolled_back_at IS NULL;
WITH expected(table_name,column_name) AS (VALUES
 ('Product','priceAuthority'),('Product','pixPrice'),('Product','publicationHoldReason'),('Loja','heroSlides'))
SELECT * FROM expected e WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns c
 WHERE c.table_schema='public' AND c.table_name=e.table_name AND c.column_name=e.column_name);
SELECT c.id AS invalid_cart_owner FROM "Cart" c LEFT JOIN "User" u ON u.id=c."userID"
WHERE u.id IS NULL OR c."lojaID" IS NULL OR c."lojaID" IS DISTINCT FROM u."lojaID";
SELECT ci.id AS invalid_item_owner FROM "CartItem" ci LEFT JOIN "Cart" c ON c.id=ci."cartID"
WHERE c.id IS NULL OR ci."lojaID" IS NULL OR ci."lojaID" IS DISTINCT FROM c."lojaID";
COMMIT;
`;
const files = [...entries.map(({ file, sql }) => [file, sql]),
  ['00-inventory-readonly.sql', inventory], ['99-postflight-readonly.sql', postflight]];
manifest.files = files.map(([file, sql]) => ({ file, sha256: sqlHash(sql) }));
for (const [file, sql] of files) await fs.writeFile(path.join(directory, file), sql, { flag: 'wx' });
await fs.writeFile(path.join(directory, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ directory, state: manifest.state, reconciliationCount: entries.length,
  productionWrites: false, productionReady: false }));
