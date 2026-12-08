import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { reconcileNuvemshopCatalogBatch } from '@/services/nuvemshop-catalog-reconciliation.service';

export const runtime = 'nodejs';
export const maxDuration = 300;

export async function POST(request: Request) {
  const secret = process.env.NUVEMSHOP_CATALOG_CRON_SECRET;
  const storeId = process.env.NUVEMSHOP_STORE_ID;
  const accessToken = process.env.NUVEMSHOP_ACCESS_TOKEN;
  const userAgent = process.env.NUVEMSHOP_USER_AGENT;
  if (process.env.NUVEMSHOP_CATALOG_RECONCILE_ENABLED !== 'true' || !secret || secret.length < 32 ||
      !storeId || !accessToken || !userAgent) {
    return NextResponse.json({ error: 'Reconciliação de catálogo desativada.' }, { status: 503 });
  }
  const supplied = request.headers.get('authorization')?.replace(/^Bearer /, '') ?? '';
  if (Buffer.byteLength(supplied) !== Buffer.byteLength(secret) ||
      !timingSafeEqual(Buffer.from(supplied), Buffer.from(secret))) {
    return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 });
  }
  try {
    const stores = await prisma.loja.findMany({ where: { nuvemshopStoreId: storeId }, select: { id: true }, take: 2 });
    if (stores.length !== 1) return NextResponse.json({ error: 'Vínculo da loja ambíguo.' }, { status: 409 });
    const result = await reconcileNuvemshopCatalogBatch({ lojaID: stores[0].id, storeId, accessToken, userAgent });
    return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'Reconciliação interrompida; cursor preservado.' }, { status: 503 });
  }
}
