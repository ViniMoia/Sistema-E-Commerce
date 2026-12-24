import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { reconciliationSpecs, reconcileMigration, sqlHash } from '../../scripts/lib/second-value-migration-plan.mjs';

test('reviewed SQL keeps every constraint, trigger, index and backfill; changes only ADD COLUMN and transaction envelope', async () => {
  assert.equal(reconciliationSpecs.length, 8);
  for (const spec of reconciliationSpecs) {
    const source = (await fs.readFile(`prisma/migrations/${spec.name}/migration.sql`, 'utf8')).replaceAll('\r\n', '\n');
    const sql = reconcileMigration(spec.name, source);
    assert.equal((sql.match(/ADD COLUMN IF NOT EXISTS/g) ?? []).length, spec.columns);
    let restored = sql.replaceAll('ADD COLUMN IF NOT EXISTS', 'ADD COLUMN');
    if (!source.includes('BEGIN;')) restored = restored.replace(/^BEGIN;\nSET LOCAL lock_timeout = '10s';\n/, '').replace(/\nCOMMIT;\n$/, '');
    assert.equal(restored, source, spec.name);
    assert.equal((sql.match(/^BEGIN;/gm) ?? []).length, 1);
    assert.equal((sql.match(/^COMMIT;/gm) ?? []).length, 1);
  }
});

test('even a same-column-count edit to historical SQL requires a new review', async () => {
  for (const spec of reconciliationSpecs) {
    const source = await fs.readFile(`prisma/migrations/${spec.name}/migration.sql`, 'utf8');
    assert.throws(() => reconcileMigration(spec.name, source + '\n-- changed'), /MIGRATION_SOURCE_CHANGED/);
    assert.equal(sqlHash(source), sqlHash(source.replaceAll('\r\n', '\n')));
    assert.equal(reconcileMigration(spec.name, source).replaceAll('\r\n', '\n'),
      reconcileMigration(spec.name, source.replaceAll('\r\n', '\n')));
  }
});

test('unknown migrations and CLI apply arguments are refused', () => {
  assert.throws(() => reconcileMigration('unreviewed', 'SELECT 1;'), /UNREVIEWED_MIGRATION/);
  const result = spawnSync(process.execPath, ['scripts/prepare-second-value-migrations.mjs', '--apply'],
    { encoding: 'utf8', windowsHide: true });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /OFFLINE_PLAN_ONLY_NO_ARGUMENTS/);
});

test('offline generator produces a complete verifiable review package without a database', async () => {
  const result = spawnSync(process.execPath, ['scripts/prepare-second-value-migrations.mjs'], {
    encoding: 'utf8', windowsHide: true,
    env: { ...process.env, DATABASE_URL: 'invalid', DIRECT_URL: 'invalid' },
  });
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout);
  const manifest = JSON.parse(await fs.readFile(`${output.directory}/manifest.json`, 'utf8'));
  assert.equal(manifest.productionWrites, false);
  assert.equal(manifest.productionReady, false);
  assert.equal(manifest.cloneValidated, false);
  assert.equal(manifest.migrations.length, 8);
  assert.equal(manifest.files.length, 10);
  for (const file of manifest.files) {
    assert.equal(sqlHash(await fs.readFile(`${output.directory}/${file.file}`, 'utf8')), file.sha256);
  }
  for (const file of ['00-inventory-readonly.sql', '99-postflight-readonly.sql']) {
    const sql = await fs.readFile(`${output.directory}/${file}`, 'utf8');
    assert.match(sql, /REPEATABLE READ READ ONLY/);
    assert.doesNotMatch(sql, /\b(?:INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|TRUNCATE)\b/);
  }
});
