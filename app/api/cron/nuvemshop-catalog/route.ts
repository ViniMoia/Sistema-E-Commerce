import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { drainNuvemshopOutbox } from '@/services/payment/payment-outbox.service';

export const runtime = 'nodejs';
export const maxDuration = 120;

export async function POST(request: Request) {
  const secret = process.env.NUVEMSHOP_CATALOG_CRON_SECRET;
  const storeId = process.env.NUVEMSHOP_STORE_ID;
  if (process.env.NUVEMSHOP_CATALOG_WORKER_ENABLED !== 'true' || !secret || secret.length < 32 || !storeId) {
    return NextResponse.json({ error: 'Executor de catálogo desativado.' }, { status: 503 });
  }
  const supplied = request.headers.get('authorization')?.replace(/^Bearer /, '') ?? '';
  if (Buffer.byteLength(supplied) !== Buffer.byteLength(secret) ||
      !timingSafeEqual(Buffer.from(supplied), Buffer.from(secret))) {
    return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 });
  }
  const limit = Number(new URL(request.url).searchParams.get('limit') ?? 1);
  if (!Number.isInteger(limit) || limit < 1 || limit > 5) {
    return NextResponse.json({ error: 'Limite inválido.' }, { status: 400 });
  }
  try {
    const summary = await drainNuvemshopOutbox(limit);
    return NextResponse.json(summary, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'Executor interrompido; trabalhos preservados.' }, { status: 503 });
  }
}
