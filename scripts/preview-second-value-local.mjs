import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { command, provisionPostgres } from './lib/disposable-postgres.mjs';
import { copyIsolatedProject, discardIsolatedProject } from './lib/isolated-project.mjs';

// Isolated visual preview. Never loads .env/.env.local/.env.homologacao, never
// uses an existing database, and never enables real payment or remote catalog.
const port = 3100;
const adminEmail = 'admin.segundo.valor@local.invalid';
const adminPassword = 'SegundoValorLocal123!';
let fixture;
let project;
let server;
let closing = false;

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
  process.stdout.write(`\nPRÉVIA LOCAL ISOLADA: http://127.0.0.1:${port}/\n`);
  process.stdout.write(`Admin: ${adminEmail} / ${adminPassword}\n`);
  process.stdout.write('CSV: use o arquivo original no painel Admin > Produtos. Nenhum pagamento real será efetuado.\n');
  await new Promise(resolve => server.once('exit', resolve));
} catch (error) {
  process.stderr.write(`Prévia local falhou: ${error instanceof Error ? error.message : 'erro desconhecido'}\n`);
  process.exitCode = 1;
} finally { await close(); }
