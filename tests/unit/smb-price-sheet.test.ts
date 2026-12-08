import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseSmbCsv } from '@/lib/integrations/smb-price-sheet';
import { smbPair } from '@/lib/product-pricing';
import { checkoutUnitPrice } from '@/lib/product-pricing';
import { Prisma } from '@prisma/client';

const csvPath = 'material/dados/CSV/segundo_valor/08.12.2026/produtos.csv';

describe('contrato de preços SMB', () => {
  it('lê a amostra real sem perder colunas, vírgulas ou campos entre aspas', () => {
    const rows = parseSmbCsv(readFileSync(csvPath));
    expect(rows).toHaveLength(578);
    expect(rows.filter(row => row.unid.trim().toUpperCase() === 'SV' || row.controle_estoque.trim() === '-1')).toHaveLength(8);
    expect(rows.find(row => row.id === '21255702')).toMatchObject({ preco_venda: '89.99', preco_venda_2: '97.99' });
    expect(rows.filter(row => row.codigo_barras.trim() === '7898511027189')).toHaveLength(2);
  });

  it('mapeia condição 1 para PIX/boleto e condição 2 para cartão', () => {
    expect(smbPair('89.99', '97.99')).toEqual({ price: '97.99', pixPrice: '89.99' });
    expect(smbPair('89.99', '0.00')).toEqual({ price: '89.99', pixPrice: null });
    expect(() => smbPair('97.99', '89.99')).toThrow('PRICE_PAIR_INVERTED');
    expect(() => smbPair('89.99', '')).toThrow('PRICE_AMOUNT_INVALID');
  });

  it('cobra a condição confirmada e ignora valores legados inválidos', () => {
    const pair = { price: new Prisma.Decimal('97.99'), pixPrice: new Prisma.Decimal('89.99') };
    for (const method of ['PIX', 'BOLETO', 'WHATSAPP_PIX']) expect(checkoutUnitPrice(pair, method).toFixed(2)).toBe('89.99');
    expect(checkoutUnitPrice(pair, 'CREDIT_CARD').toFixed(2)).toBe('97.99');
    expect(checkoutUnitPrice({ ...pair, pixPrice: new Prisma.Decimal('99.99') }, 'BOLETO').toFixed(2)).toBe('97.99');
    expect(checkoutUnitPrice({ ...pair, pixPrice: null }, 'PIX').toFixed(2)).toBe('97.99');
  });

  it('rejeita CSV malformado e cabeçalho sem colunas de preço', () => {
    expect(() => parseSmbCsv(new TextEncoder().encode('id;preco_venda\n1;89.99'))).toThrow('CSV_HEADER_INVALID');
    const bytes = readFileSync(csvPath);
    expect(() => parseSmbCsv(bytes.subarray(0, 32))).toThrow();
  });
});
