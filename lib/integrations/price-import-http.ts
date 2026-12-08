import { NextResponse } from 'next/server';
import { requirePurchaseAdmin } from '@/lib/auth/guards';

export async function authorizePriceImport(request: Request) {
  if (process.env.SMB_PRICE_IMPORT_ENABLED !== '1') {
    return NextResponse.json({ error: 'Importação desativada neste ambiente.' }, { status: 404 });
  }
  const guard = await requirePurchaseAdmin(request);
  if (guard instanceof NextResponse) return guard;
  const origin = request.headers.get('origin');
  const site = request.headers.get('sec-fetch-site');
  if (site === 'cross-site' || (origin && origin !== new URL(request.url).origin)) {
    return NextResponse.json({ error: 'Origem não autorizada.' }, { status: 403 });
  }
  return guard;
}

export function priceImportError(error: unknown) {
  const message = error instanceof Error ? error.message : 'PRICE_IMPORT_FAILED';
  if (message === 'CSV_TOO_LARGE' || message === 'CSV_FIELD_TOO_LARGE') return NextResponse.json({ error: message }, { status: 413 });
  if (message.includes('CHANGED') || message.includes('CONFLICT') || message === 'PRICE_PLAN_EXPIRED') {
    return NextResponse.json({ error: message }, { status: 409 });
  }
  if (message.startsWith('CSV_') || message.startsWith('PRICE_')) {
    return NextResponse.json({ error: message }, { status: 422 });
  }
  return NextResponse.json({ error: 'Falha na operação de preço.' }, { status: 500 });
}
