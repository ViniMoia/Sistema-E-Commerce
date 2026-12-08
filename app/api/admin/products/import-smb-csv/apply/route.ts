import { NextResponse } from 'next/server';
import { authorizePriceImport, priceImportError } from '@/lib/integrations/price-import-http';
import { beginPriceImport } from '@/services/smb-price-import.service';
import { readBoundedCsv } from '@/lib/integrations/smb-price-sheet';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const guard = await authorizePriceImport(request);
  if (guard instanceof NextResponse) return guard;
  try {
    const body = JSON.parse(new TextDecoder().decode(await readBoundedCsv(request))) as { token?: string };
    if (typeof body.token !== 'string') return NextResponse.json({ error: 'Plano ausente.' }, { status: 422 });
    const result = await beginPriceImport(body.token, guard.user.lojaID, guard.user.id);
    return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return priceImportError(error); }
}
