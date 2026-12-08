import { NextResponse } from 'next/server';
import { authorizePriceImport, priceImportError } from '@/lib/integrations/price-import-http';
import { continuePriceImport, getPriceImport } from '@/services/smb-price-import.service';

export const runtime = 'nodejs';

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context) {
  const guard = await authorizePriceImport(request);
  if (guard instanceof NextResponse) return guard;
  try {
    const { id } = await context.params;
    return NextResponse.json(await getPriceImport(id, guard.user.lojaID, guard.user.id),
      { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return priceImportError(error); }
}

export async function POST(request: Request, context: Context) {
  const guard = await authorizePriceImport(request);
  if (guard instanceof NextResponse) return guard;
  try {
    const { id } = await context.params;
    return NextResponse.json(await continuePriceImport(id, guard.user.lojaID, guard.user.id),
      { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return priceImportError(error); }
}
