import { Prisma, ProductPriceAuthority } from '@prisma/client';

export type PricePair = { price: string; pixPrice: string | null };
export type PriceSource = ProductPriceAuthority;

const MONEY = /^(0|[1-9]\d{0,7})\.(\d{2})$/;

export function cents(value: string): bigint {
  const match = MONEY.exec(value);
  if (!match) throw new Error('PRICE_AMOUNT_INVALID');
  return BigInt(match[1]) * BigInt(100) + BigInt(match[2]);
}

export function fromCents(value: bigint): string {
  if (value < BigInt(0) || value > BigInt(9999999999)) throw new Error('PRICE_AMOUNT_INVALID');
  return `${value / BigInt(100)}.${String(value % BigInt(100)).padStart(2, '0')}`;
}

export function money(value: number | string | Prisma.Decimal): string {
  const decimal = new Prisma.Decimal(value);
  if (!decimal.isFinite() || decimal.decimalPlaces() > 2 || decimal.lte(0) || decimal.gte('100000000')) {
    throw new Error('PRICE_AMOUNT_INVALID');
  }
  return decimal.toFixed(2);
}

export function validPair(pair: PricePair): PricePair {
  const card = cents(pair.price);
  if (card <= BigInt(0)) throw new Error('PRICE_AMOUNT_INVALID');
  if (pair.pixPrice !== null) {
    const pix = cents(pair.pixPrice);
    if (pix <= BigInt(0) || pix >= card) throw new Error('PRICE_PAIR_INVALID');
  }
  return pair;
}

export function smbPair(first: string, second: string): PricePair {
  const pix = cents(first), card = cents(second);
  if (pix <= BigInt(0)) throw new Error('PRICE_AMOUNT_INVALID');
  if (card === BigInt(0) || card === pix) return { price: fromCents(pix), pixPrice: null };
  if (card < pix) throw new Error('PRICE_PAIR_INVERTED');
  return validPair({ price: fromCents(card), pixPrice: fromCents(pix) });
}

export function samePair(a: PricePair, b: PricePair): boolean {
  return a.price === b.price && a.pixPrice === b.pixPrice;
}

export function checkoutUnitPrice(product: { price: Prisma.Decimal; pixPrice: Prisma.Decimal | null }, method: string): Prisma.Decimal {
  const firstCondition = method === 'PIX' || method === 'BOLETO' || method === 'WHATSAPP_PIX';
  return firstCondition && product.pixPrice?.gt(0) && product.pixPrice.lt(product.price)
    ? product.pixPrice : product.price;
}
