import { NextResponse } from 'next/server';
import { authorizePriceImport, priceImportError } from '@/lib/integrations/price-import-http';
import { listPriceImports } from '@/services/smb-price-import.service';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const guard = await authorizePriceImport(request);
  if (guard instanceof NextResponse) return guard;
  try {
    return NextResponse.json(await listPriceImports(guard.user.lojaID, guard.user.id),
      { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return priceImportError(error); }
}
