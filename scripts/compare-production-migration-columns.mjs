import fs from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { PrismaClient } from '@prisma/client';
import { sourceUrl } from './sync-main-hml-freight-settings.mjs';
import { targetUrl } from './import-jt-homologation.mjs';

if (process.argv.length !== 2) throw new Error('READ_ONLY_COMPARE_ONLY');
const main = parseEnv(await fs.readFile('.env', 'utf8'));
const hml = parseEnv(await fs.readFile('.env.homologacao', 'utf8'));
process.env.PGOPTIONS = '-c default_transaction_read_only=on -c statement_timeout=15000';
const clients = [sourceUrl(main.DIRECT_URL ?? main.DATABASE_URL), targetUrl(hml.DATABASE_URL_UNPOOLED)]
  .map(url => new PrismaClient({ datasources: { db: { url } }, log: [] }));
try {
  const query = db => db.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    return tx.$queryRawUnsafe(`SELECT table_name,column_name,udt_name,is_nullable,column_default
      FROM information_schema.columns WHERE table_schema='public' AND (table_name,column_name) IN
      (('AuditLog','effectKey'),('AuditLog','systemActor'),('Cart','version'),
       ('Loja','configurationVersion'),('LoyaltyTransaction','effectKey'),('LoyaltyWallet','debt'),
       ('Order','buyerID'),('Order','checkoutIntentID'),('Order','financialSnapshot'),('Order','version'),
       ('OrderStatusHistory','commandKey'),('OrderStatusHistory','systemActor'),
       ('Product','inventoryVersion'),('Product','retiredAt'),('Product','unavailableStock'),
       ('ProductVariants','inventoryVersion'),('ProductVariants','retiredAt'),('ProductVariants','unavailableStock'))
      ORDER BY table_name,column_name`);
  }, { isolationLevel: 'RepeatableRead', timeout: 20000 });
  const [prod, homolog] = await Promise.all(clients.map(query));
  const byKey = new Map(homolog.map(row => [`${row.table_name}.${row.column_name}`, row]));
  const mismatches = prod.filter(row => {
    const same = byKey.get(`${row.table_name}.${row.column_name}`);
    return !same || row.udt_name !== same.udt_name || row.is_nullable !== same.is_nullable ||
      row.column_default !== same.column_default;
  }).map(row => ({ key: `${row.table_name}.${row.column_name}`, prod: row, homolog: byKey.get(`${row.table_name}.${row.column_name}`) }));
  console.log(JSON.stringify({ compared: prod.length, mismatches }));
} catch {
  console.error('MIGRATION_COLUMN_COMPARE_FAILED');
  process.exitCode = 1;
} finally { await Promise.all(clients.map(client => client.$disconnect())); }
