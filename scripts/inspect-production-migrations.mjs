import fs from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { PrismaClient } from '@prisma/client';
import { sourceUrl } from './sync-main-hml-freight-settings.mjs';

if (process.argv.length !== 2) throw new Error('READ_ONLY_INSPECTION_ONLY');
const env = parseEnv(await fs.readFile('.env', 'utf8'));
process.env.PGOPTIONS = '-c default_transaction_read_only=on -c statement_timeout=15000';
const db = new PrismaClient({ datasources: { db: { url: sourceUrl(env.DIRECT_URL ?? env.DATABASE_URL) } }, log: [] });
const repositoryMigrations = (await fs.readdir('prisma/migrations')).filter(name => /^\d{14}_/.test(name)).sort();
try {
  const result = await db.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const [readOnly] = await tx.$queryRawUnsafe("SELECT current_setting('transaction_read_only') AS value");
    if (readOnly.value !== 'on') throw new Error('PRODUCTION_READ_ONLY_REQUIRED');
    const completed = await tx.$queryRawUnsafe(`SELECT migration_name FROM public."_prisma_migrations"
      WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name`);
    const completedNames = new Set(completed.map(row => row.migration_name));
    const pending = repositoryMigrations.filter(name => !completedNames.has(name));
    const applicationColumns = await tx.$queryRawUnsafe(`SELECT table_name,column_name FROM information_schema.columns
      WHERE table_schema='public' AND (table_name,column_name) IN
      (('Product','priceAuthority'),('Product','pixPrice'),('Product','publicationHoldReason'),('Loja','heroSlides'))
      ORDER BY table_name,column_name`);
    const [counts] = await tx.$queryRawUnsafe(`SELECT
      (SELECT count(*)::int FROM "Product") AS products,
      (SELECT count(*)::int FROM "ProductVariants") AS variants,
      (SELECT count(*)::int FROM "Order") AS orders`);
    const failed = await tx.$queryRawUnsafe(`SELECT migration_name, started_at, finished_at, rolled_back_at, logs
      FROM public."_prisma_migrations" WHERE finished_at IS NULL AND rolled_back_at IS NULL
      ORDER BY started_at`);
    const [audit] = await tx.$queryRawUnsafe(`SELECT count(*)::int AS total,
      count(*) FILTER (WHERE "effectKey" IS NOT NULL)::int AS populated
      FROM public."AuditLog"`);
    const indexes = await tx.$queryRawUnsafe(`SELECT indexname FROM pg_indexes
      WHERE schemaname='public' AND tablename='AuditLog' AND indexdef LIKE '%effectKey%'`);
    const overlappingColumns = await tx.$queryRawUnsafe(`SELECT table_name,column_name FROM information_schema.columns
      WHERE table_schema='public' AND (table_name,column_name) IN
      (('AuditLog','actorType'),('AuditLog','effectKey'),('AuditLog','systemActor'),
       ('Cart','version'),('Loja','configurationVersion'),('LoyaltyTransaction','effectKey'),
       ('LoyaltyWallet','debt'),('Order','buyerID'),('Order','checkoutIntentID'),
       ('Order','financialSnapshot'),('Order','version'),('OrderStatusHistory','actorType'),
       ('OrderStatusHistory','commandKey'),('OrderStatusHistory','previousStatus'),
       ('OrderStatusHistory','systemActor'),('Product','inventoryVersion'),('Product','retiredAt'),
       ('Product','unavailableStock'),('ProductVariants','inventoryVersion'),
       ('ProductVariants','retiredAt'),('ProductVariants','unavailableStock'))
      ORDER BY table_name,column_name`);
    const objects = await tx.$queryRawUnsafe(`SELECT c.relname,c.relkind FROM pg_class c
      JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN
      ('OrderBuyer','CheckoutIntent','PaymentAttempt','PaymentCharge','FinancialFact',
       'InventoryReservation','LoyaltyLot','LoyaltyAllocation','PaymentInbox','CommerceOutbox',
       'FreightQuote','AuditLog_effectKey_key','LoyaltyTransaction_effectKey_key') ORDER BY c.relname`);
    const types = await tx.$queryRawUnsafe(`SELECT typname FROM pg_type WHERE typname IN
      ('CommerceActorType','CheckoutIntentStatus','PaymentAttemptStatus','ReservationStatus',
       'DurableWorkStatus','FinancialFactType') ORDER BY typname`);
    const [tenant] = await tx.$queryRawUnsafe(`SELECT
      (SELECT count(*)::int FROM "Cart") AS carts,
      (SELECT count(*)::int FROM "CartItem") AS cart_items,
      (SELECT count(*)::int FROM "Cart" WHERE "lojaID" IS NULL) AS cart_null_store,
      (SELECT count(*)::int FROM "CartItem" WHERE "lojaID" IS NULL) AS cart_item_null_store,
      (SELECT count(*)::int FROM "Cart" c JOIN "User" u ON u.id=c."userID"
        WHERE c."lojaID" IS NULL OR c."lojaID"<>u."lojaID") AS cart_owner_mismatch,
      (SELECT count(*)::int FROM "CartItem" ci JOIN "Cart" c ON c.id=ci."cartID"
        WHERE ci."lojaID" IS NULL OR ci."lojaID"<>c."lojaID") AS cart_item_owner_mismatch`);
    return { failed, audit, effectKeyIndexes: indexes.map(row => row.indexname), overlappingColumns, objects, types, tenant,
      pending, lastCompleted: completed.at(-1)?.migration_name ?? null, applicationColumns, counts };
  }, { isolationLevel: 'RepeatableRead', timeout: 20000 });
  console.log(JSON.stringify({ failed: result.failed.map(row => ({ migration: row.migration_name,
    startedAt: row.started_at, log: String(row.logs ?? '').slice(0, 3000) })),
    audit: result.audit, effectKeyIndexes: result.effectKeyIndexes,
    overlappingColumns: result.overlappingColumns, objects: result.objects, types: result.types,
    tenant: result.tenant, pending: result.pending, lastCompleted: result.lastCompleted,
    applicationColumns: result.applicationColumns, counts: result.counts,
    capturedAt: new Date().toISOString(), readOnly: true }));
} catch {
  console.error('PRODUCTION_MIGRATION_INSPECTION_FAILED');
  process.exitCode = 1;
} finally { await db.$disconnect(); }
