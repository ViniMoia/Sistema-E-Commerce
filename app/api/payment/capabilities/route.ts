import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getLojaFromHeaders } from '@/lib/tenant';
import { paymentCapabilities } from '@/services/payment/capabilities.service';
import { asaasPaymentAdapter } from '@/services/asaas/asaas.adapter';
import { getPaymentConfig } from '@/lib/config/payment.config';

async function isolatedPaymentPreview(slug: string) {
  if (process.env.LOCAL_PAYMENT_PREVIEW !== '1' || process.env.PAYMENT_REMOTE_ENABLED !== 'false'
    || slug !== 'segundo-valor-local' || !/^[a-f0-9]{32}$/.test(process.env.TEST_RUN_ID ?? '')) return false;
  const url = process.env.DATABASE_URL;
  if (!url || url !== process.env.TEST_DATABASE_URL) return false;
  try {
    const parsed = new URL(url);
    if (parsed.hostname !== '127.0.0.1' || !/^ecommerce_test_[a-f0-9]{32}$/.test(parsed.pathname.slice(1))) return false;
    const sentinel = await prisma.$queryRaw<Array<{ run_id: string }>>`
      SELECT run_id FROM public."_TestDatabaseSentinel" WHERE id = 1`;
    return sentinel[0]?.run_id === process.env.TEST_RUN_ID;
  } catch { return false; }
}
export async function GET() {
  const tenant = await getLojaFromHeaders();
  if (!tenant) return NextResponse.json({ error: 'Loja não encontrada.' }, { status: 404 });
  try {
    const store = await prisma.loja.findUniqueOrThrow({ where: { id: tenant.id } });
    if (await isolatedPaymentPreview(store.slug)) {
      const config = getPaymentConfig();
      const methods = (['PIX', 'CREDIT_CARD', 'BOLETO'] as const).filter(method =>
        (method === 'PIX' && store.enablePix) || (method === 'CREDIT_CARD' && store.enableCreditCard)
        || (method === 'BOLETO' && store.enableBoleto));
      return NextResponse.json({ schemaVersion: 1, lojaID: store.id,
        configurationVersion: store.configurationVersion, methods,
        maximumInstallments: config.installmentMaxCount, config, previewOnly: true },
      { headers: { 'Cache-Control': 'private, no-store' } });
    }
    return NextResponse.json(await paymentCapabilities(store, asaasPaymentAdapter), { headers: { 'Cache-Control': 'private, no-store' } });
  } catch { return NextResponse.json({ error: 'Pagamento temporariamente indisponível.' }, { status: 503 }); }
}
