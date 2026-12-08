import { NextResponse } from 'next/server';
import { authorizePriceImport, priceImportError } from '@/lib/integrations/price-import-http';
import { previewSmbPrices, readBoundedCsv } from '@/lib/integrations/smb-price-sheet';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const guard = await authorizePriceImport(request);
  if (guard instanceof NextResponse) return guard;
  try {
    const encoding = request.headers.get('x-csv-encoding') === 'windows-1252' ? 'windows-1252' : 'utf-8';
    const manualHeader = request.headers.get('x-manual-overrides') ?? '';
    if (manualHeader.length > 4096) return NextResponse.json({ error: 'Seleção manual muito grande.' }, { status: 413 });
    const manualOverrides = manualHeader ? manualHeader.split(',') : [];
    const bytes = await readBoundedCsv(request);
    const preview = await previewSmbPrices(bytes, guard.user.lojaID, guard.user.id, encoding, manualOverrides);
    return NextResponse.json(preview, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return priceImportError(error); }
}
