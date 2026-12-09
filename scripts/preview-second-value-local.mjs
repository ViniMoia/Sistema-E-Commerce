import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import fs from 'node:fs/promises';
import { parseEnv } from 'node:util';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { command, provisionPostgres } from './lib/disposable-postgres.mjs';
import { copyIsolatedProject, discardIsolatedProject } from './lib/isolated-project.mjs';
import { readCatalog } from './import-main-hml-catalog.mjs';
import { sourceUrl } from './sync-main-hml-freight-settings.mjs';
import { targetUrl, STORE_ID } from './import-jt-homologation.mjs';

// Default: two synthetic products. Catalog modes read only a pinned source
// store, then copy public catalog fields into disposable PostgreSQL.
// Neither mode enables real payments or the remote catalog worker.
const port = 3100;
const mode = process.argv[2];
const catalogMode = mode === '--catalogo-local' || mode === '--catalogo-homologacao-local';
if (process.argv.length > 3 || (mode && !catalogMode)) throw new Error('Argumento de prévia inválido.');
const adminEmail = 'admin.segundo.valor@local.invalid';
const adminPassword = 'SegundoValorLocal123!';
let fixture;
let project;
let server;
let closing = false;

async function copyCatalog(db, source, lojaID, userID) {
  const batch = async (model, rows) => {
    for (let index = 0; index < rows.length; index += 100) {
      await model.createMany({ data: rows.slice(index, index + 100) });
    }
  };
  await batch(db.brand, source.brands.map(row => ({ ...row, lojaID })));
  await batch(db.categoryTag, source.categories.map(row => ({ ...row, lojaID })));
  await batch(db.product, source.products.map(row => ({ ...row, lojaID, userID })));
  await batch(db.productVariants, source.variants);
  await batch(db.productCategoryTag, source.links);
  const count = await db.product.count({ where: { lojaID } });
  if (count !== source.products.length) throw new Error('Contagem da cópia local divergente.');
  return count;
}

async function applyLocalCsv() {
  const base = `http://127.0.0.1:${port}`;
  const login = await fetch(`${base}/api/auth/login`, { method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: adminEmail, password: adminPassword }) });
  const cookie = login.headers.get('set-cookie')?.split(';')[0];
  if (!login.ok || !cookie?.startsWith('session_id=')) throw new Error('Login da prévia local falhou.');
  const csv = await fs.readFile('material/dados/CSV/segundo_valor/08.12.2026/produtos.csv');
  const encoding = (() => { try { new TextDecoder('utf-8', { fatal: true }).decode(csv); return 'utf-8'; }
    catch { return 'windows-1252'; } })();
  const previewResponse = await fetch(`${base}/api/admin/products/import-smb-csv/preview`, {
    method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'text/csv', 'x-csv-encoding': encoding }, body: csv });
  if (!previewResponse.ok) throw new Error(`Prévia CSV local falhou (HTTP ${previewResponse.status}).`);
  const preview = await previewResponse.json();
  if (preview.plan.counts.total !== 578 || !preview.plan.entries.length) throw new Error('Plano CSV local inesperado.');
  process.stdout.write(`Catálogo local: ${preview.plan.entries.length} candidatos; ${preview.plan.excluded.length} excluídos para revisão.\n`);
  if (mode === '--catalogo-homologacao-local') {
    const hold = preview.plan.entries.filter(entry => entry.afterHold === 'MISSING_SMB_SECOND_PRICE');
    process.stdout.write(`Homologação: ${hold.length} produtos vinculados serão ocultados pela carga; IDs SMB: ${hold.map(entry => entry.smbId).join(',')}.\n`);
    process.stdout.write(`Exclusões da prévia: ${JSON.stringify(preview.plan.excluded)}\n`);
  }
  let progress;
  do {
    const route = progress ? `/api/admin/products/import-smb-csv/${progress.id}` : '/api/admin/products/import-smb-csv/apply';
    const response = await fetch(`${base}${route}`, { method: 'POST', headers: { Cookie: cookie,
      ...(progress ? {} : { 'Content-Type': 'application/json' }) },
      ...(progress ? {} : { body: JSON.stringify({ token: preview.token }) }) });
    if (!response.ok) throw new Error(`Aplicação CSV local falhou (HTTP ${response.status}).`);
    progress = await response.json();
  } while (progress.status === 'RUNNING' && progress.nextChunk < progress.chunkCount);
  if (progress.status !== 'COMPLETED') throw new Error(`Importação local não concluída: ${progress.status}.`);
  process.stdout.write(`Preços aplicados somente no banco descartável: ${progress.changed}.\n`);
  return { copied: preview.plan.entries.length, changed: progress.changed };
}

async function close() {
  if (closing) return;
  closing = true;
  if (server?.pid && server.exitCode === null && server.signalCode === null) {
    if (process.platform === 'win32') {
      await command('taskkill', ['/PID', String(server.pid), '/T', '/F'], { capture: true }).catch(() => {});
    } else server.kill('SIGTERM');
  }
  if (project) await discardIsolatedProject(project);
  if (fixture) await fixture.dispose();
}

process.once('SIGINT', () => { void close().finally(() => process.exit(0)); });
process.once('SIGTERM', () => { void close().finally(() => process.exit(0)); });

try {
  let sourceCatalog;
  if (catalogMode) {
    const homologation = mode === '--catalogo-homologacao-local';
    const localEnv = parseEnv(await fs.readFile(homologation ? '.env.homologacao' : '.env', 'utf8'));
    const sourceDb = new PrismaClient({ datasources: { db: {
      url: homologation ? targetUrl(localEnv.DATABASE_URL_UNPOOLED)
        : sourceUrl(localEnv.DIRECT_URL ?? localEnv.DATABASE_URL),
    } }, log: [] });
    try { sourceCatalog = await readCatalog(sourceDb, homologation ? STORE_ID : undefined); }
    finally { await sourceDb.$disconnect(); }
    if (sourceCatalog.products.length < 1 || sourceCatalog.products.length > 2000) throw new Error('Catálogo de origem fora do limite da prévia.');
    process.stdout.write(`Catálogo de ${homologation ? 'homologação' : 'origem'} lido somente para cópia local: ${sourceCatalog.products.length} produtos.\n`);
  }
  fixture = await provisionPostgres();
  const env = { ...fixture.env, NODE_ENV: 'development',
    SESSION_SECRET: randomBytes(32).toString('hex'),
    PRICE_IMPORT_SECRET: randomBytes(32).toString('hex'),
    SMB_PRICE_IMPORT_ENABLED: '1', NEXT_PUBLIC_SMB_PRICE_IMPORT_ENABLED: '1',
    DEFAULT_LOJA_SLUG: 'segundo-valor-local', NEXT_PUBLIC_DEFAULT_LOJA_SLUG: 'segundo-valor-local',
    NEXT_PUBLIC_APP_URL: `http://127.0.0.1:${port}`,
    PAYMENT_REMOTE_ENABLED: 'false', PAYMENT_WORKER_ENABLED: 'false',
    LOCAL_PAYMENT_PREVIEW: '1',
    NUVEMSHOP_CATALOG_WORKER_ENABLED: 'false', NUVEMSHOP_CATALOG_RECONCILE_ENABLED: 'false',
  };
  await command(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], { env, capture: true });
  await fixture.mark();
  const db = new PrismaClient({ datasources: { db: { url: fixture.env.TEST_DATABASE_URL } } });
  try {
    const store = await db.loja.create({ data: {
      slug: 'segundo-valor-local', name: 'Segundo Valor — demonstração local',
      description: 'Catálogo descartável para visualizar condições de pagamento.',
      coverImageUrl: 'https://via.placeholder.com/1200x400.png',
      enablePickup: true, enableNoFreight: true,
      enablePix: true, enableCreditCard: true, enableBoleto: true,
    } });
    const admin = await db.user.create({ data: {
      lojaID: store.id, name: 'Administrador local', email: adminEmail,
      password: await bcrypt.hash(adminPassword, 10), role: 'ADMIN', status: 'ACTIVE',
    } });
    if (sourceCatalog) await copyCatalog(db, sourceCatalog, store.id, admin.id);
    else {
      const product = { lojaID: store.id, userID: admin.id,
        description: 'Produto de demonstração para visualizar as duas condições comerciais.',
        imageUrl: 'https://via.placeholder.com/600x600.png', stock: 10,
        productVariants: { create: { size: 'Único', color: 'Padrão', stock: 10 } },
      };
      await db.product.create({ data: { ...product, name: 'Demonstração de dois valores',
        price: '97.99', pixPrice: '89.99', priceAuthority: 'ERP_SHEET',
      } });
      await db.product.create({ data: { ...product, name: 'CERA CARNAUBA PLUS 1,5L',
        barcode: '7898511027929', price: '89.99', pixPrice: null,
        priceAuthority: 'LEGACY_UNCLASSIFIED',
      } });
    }
  } finally { await db.$disconnect(); }

  project = await copyIsolatedProject();
  server = spawn(process.execPath,
    ['node_modules/next/dist/bin/next', 'dev', '--webpack', '--hostname', '127.0.0.1', '--port', String(port)],
    { cwd: project, env, shell: false, windowsHide: true, stdio: 'inherit' });
  for (let attempt = 0; attempt < 90; attempt++) {
    if (server.exitCode !== null) throw new Error('Servidor local encerrou antes de ficar pronto.');
    try {
      const response = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(5000) });
      if (response.ok) break;
      if (attempt === 89) throw new Error(`Prévia respondeu HTTP ${response.status}.`);
    } catch (error) { if (attempt === 89) throw error; }
    await delay(1000);
  }
  if (catalogMode) await applyLocalCsv();
  process.stdout.write(`\nPRÉVIA LOCAL ISOLADA: http://127.0.0.1:${port}/\n`);
  process.stdout.write(`Admin: ${adminEmail} / ${adminPassword}\n`);
  process.stdout.write(catalogMode
    ? 'Catálogo e CSV copiados apenas para o banco descartável. Nenhum pagamento real será efetuado.\n'
    : 'CSV: use o arquivo original no painel Admin > Produtos. Nenhum pagamento real será efetuado.\n');
  await new Promise(resolve => server.once('exit', resolve));
} catch (error) {
  process.stderr.write(`Prévia local falhou: ${error instanceof Error ? error.message : 'erro desconhecido'}\n`);
  process.exitCode = 1;
} finally { await close(); }
