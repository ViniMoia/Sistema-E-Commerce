import { createHash } from 'node:crypto';

// Reviewed against the clone rehearsal in d5ba14c and candidate 06fa804.
// Hashes normalize CRLF only; any other SQL change requires a new review.
export const reconciliationSpecs = Object.freeze([
  ['20261004000000_commerce_contracts_expansion', 21, '1760aad82ac3da85bb1e6dcc37eff8c27a3dd756b1004d03062877605494568f'],
  ['20261005000000_purchase_tenant_scope', 2, 'c5378d9e6b0264c5c8f115db7be248c9b2cd9a8ed6a1165adcffc5c37dbf3dbf'],
  ['20261005020000_order_command_receipts', 2, '328d6f42e51c62cd99687d6f5df753c7d6d1158f7ce3959f3aab1cfc21f8d82a'],
  ['20261005030000_catalog_revision', 1, '799cd1b63f603a40913a8b659fe9309498afb5d963b0c348782e8b9be6b3027d'],
  ['20261005050000_loyalty_lot_accounting', 9, 'fe3d61c43bc181c6721d658cd001fa44d916d5d6f2d5e00f2151a6641f19ed63'],
  ['20261005070000_freight_authority', 7, '0eff0cb894e4c30c490caff91a2ebbc670690224e2c12e191f9e01d501cc6bf5'],
  ['20261005080000_payment_plan_authority', 9, '397c32f5815544ff01dd967106f34346788c5fa4611c7a875101da49605cb671'],
  ['20261005090000_checkout_intent_authority', 3, '51e07e1d6235e6503cfa46fb9d1b0e7fef9e21a1b7f2e31ec7e337ab22f2441a'],
].map(([name, columns, sourceSha256]) => Object.freeze({ name, columns, sourceSha256 })));

export function sqlHash(sql) {
  return createHash('sha256').update(sql.replaceAll('\r\n', '\n')).digest('hex');
}

export function reconcileMigration(name, source) {
  const spec = reconciliationSpecs.find(item => item.name === name);
  if (!spec) throw new Error('UNREVIEWED_MIGRATION');
  if (sqlHash(source) !== spec.sourceSha256) throw new Error(`MIGRATION_SOURCE_CHANGED: ${name}`);
  let count = 0;
  const sql = source.replace(/ADD COLUMN(\s+)(?=["A-Za-z])/g, (_match, spacing) => {
    count++;
    return `ADD COLUMN IF NOT EXISTS${spacing}`;
  });
  if (count !== spec.columns) throw new Error(`MIGRATION_COLUMN_COUNT_CHANGED: ${name}`);
  // The other six historical files already carry their own transaction.
  return /^(?:--[^\n]*\n\s*)*BEGIN;/i.test(sql.trimStart())
    ? sql : `BEGIN;\nSET LOCAL lock_timeout = '10s';\n${sql}\nCOMMIT;\n`;
}
