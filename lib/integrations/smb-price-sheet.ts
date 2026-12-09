import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { Prisma, ProductPriceAuthority } from '@prisma/client';
import prisma from '@/lib/prisma';
import { smbPair, type PricePair } from '@/lib/product-pricing';

export const CSV_MAX_BYTES = 1_048_576;
const MAX_ROWS = 5_000;
const MAX_FIELD = 65_536;
const HEADER = ['id', 'codigo_barras', 'codigo_interno', 'descricao', 'unid', 'controle_estoque', 'preco_venda', 'preco_venda_2'];
const FIRST_LOAD_REVIEW = new Set(['15101451', '15101467', '21552324', '21592055']);
const RULE_VERSION = 'SMB_PRICE_PUBLICATION_2026_12_08';
const POLICY_FINGERPRINT = createHash('sha256')
  .update('PIX:1;WHATSAPP_PIX:1;BOLETO:1;CREDIT_CARD:2;FREIGHT:2;MISSING_SECOND:HOLD')
  .digest('hex');

export type PricePlanEntry = {
  smbId: string; productId: string; code: string; version: number;
  before: PricePair; beforeAuthority: ProductPriceAuthority;
  beforeHold: string | null; afterHold: string | null;
  after: PricePair; overrideManual: boolean;
};
export type PricePlan = {
  schemaVersion: 1; operationId: string; lojaID: string; actorId: string;
  ruleVersion: string; policyFingerprint: string; encoding: 'utf-8' | 'windows-1252';
  fileHash: string; issuedAt: number; expiresAt: number;
  entries: PricePlanEntry[];
  excluded: Array<{ smbId: string; code: string }>;
  counts: { total: number; services: number; dual: number; single: number; candidates: number };
};

function signingSecret(): string {
  const secret = process.env.PRICE_IMPORT_SECRET ?? '';
  if (secret.length < 32) throw new Error('PRICE_IMPORT_SECRET_MISSING');
  return secret;
}

function encode(plan: PricePlan): string {
  const payload = Buffer.from(JSON.stringify(plan)).toString('base64url');
  const signature = createHmac('sha256', signingSecret()).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

export function verifyPricePlan(token: string, lojaID: string, actorId: string): PricePlan {
  if (!token || token.length > 1_000_000) throw new Error('PRICE_PLAN_INVALID');
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) throw new Error('PRICE_PLAN_INVALID');
  const expected = Buffer.from(createHmac('sha256', signingSecret()).update(parts[0]).digest('base64url'));
  const actual = Buffer.from(parts[1]);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new Error('PRICE_PLAN_INVALID');
  let plan: PricePlan;
  try { plan = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as PricePlan; }
  catch { throw new Error('PRICE_PLAN_INVALID'); }
  if (plan.schemaVersion !== 1 || plan.ruleVersion !== RULE_VERSION ||
      plan.policyFingerprint !== POLICY_FINGERPRINT || plan.lojaID !== lojaID || plan.actorId !== actorId ||
      !Array.isArray(plan.entries) || plan.entries.length > 1_000 || !Array.isArray(plan.excluded) ||
      !Number.isFinite(plan.expiresAt) || plan.expiresAt < Date.now()) throw new Error('PRICE_PLAN_EXPIRED');
  return plan;
}

export async function readBoundedCsv(request: Request): Promise<Uint8Array> {
  const reader = request.body?.getReader();
  if (!reader) throw new Error('CSV_EMPTY');
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      total += next.value.byteLength;
      if (total > CSV_MAX_BYTES) throw new Error('CSV_TOO_LARGE');
      chunks.push(next.value);
    }
  } finally { reader.releaseLock(); }
  if (!total) throw new Error('CSV_EMPTY');
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

export function parseSmbCsv(bytes: Uint8Array, encoding: 'utf-8' | 'windows-1252' = 'utf-8') {
  if (bytes.byteLength > CSV_MAX_BYTES) throw new Error('CSV_TOO_LARGE');
  const input = new TextDecoder(encoding, { fatal: encoding === 'utf-8' }).decode(bytes).replace(/^\uFEFF/, '');
  const records: string[][] = [];
  let record: string[] = [], field = '', quoted = false, afterQuote = false, atStart = true;
  const append = () => { if (field.length > MAX_FIELD) throw new Error('CSV_FIELD_TOO_LARGE'); record.push(field); field = ''; atStart = true; afterQuote = false; };
  const end = () => { append(); records.push(record); record = []; if (records.length > MAX_ROWS + 1) throw new Error('CSV_TOO_MANY_ROWS'); };
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"' && input[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') { quoted = false; afterQuote = true; }
      else field += ch;
    } else if (afterQuote) {
      if (ch === ';') append();
      else if (ch === '\r' || ch === '\n') { end(); if (ch === '\r' && input[i + 1] === '\n') i++; }
      else throw new Error('CSV_INVALID_QUOTE');
    } else if (ch === '"' && atStart) { quoted = true; atStart = false; }
    else if (ch === '"') throw new Error('CSV_INVALID_QUOTE');
    else if (ch === ';') append();
    else if (ch === '\r' || ch === '\n') { end(); if (ch === '\r' && input[i + 1] === '\n') i++; }
    else { field += ch; atStart = false; }
    if (field.length > MAX_FIELD) throw new Error('CSV_FIELD_TOO_LARGE');
  }
  if (quoted) throw new Error('CSV_UNTERMINATED_QUOTE');
  if (field || record.length || afterQuote || !atStart) end();
  const headers = records.shift();
  if (!headers || new Set(headers).size !== headers.length || HEADER.some(key => !headers.includes(key))) throw new Error('CSV_HEADER_INVALID');
  const rows = records.map((fields, index) => {
    if (fields.length !== headers.length) throw new Error(`CSV_COLUMN_COUNT:${index + 2}`);
    return Object.fromEntries(headers.map((key, column) => [key, fields[column]])) as Record<string, string>;
  });
  return rows;
}

export async function previewSmbPrices(bytes: Uint8Array, lojaID: string, actorId: string,
  encoding: 'utf-8' | 'windows-1252' = 'utf-8', manualOverrideIds: string[] = []) {
  if (manualOverrideIds.length > 100 || manualOverrideIds.some(id => !/^\d{1,30}$/.test(id)) ||
      new Set(manualOverrideIds).size !== manualOverrideIds.length) throw new Error('PRICE_MANUAL_SELECTION_INVALID');
  const overrideSet = new Set(manualOverrideIds);
  const rows = parseSmbCsv(bytes, encoding);
  const products = await prisma.product.findMany({ where: { lojaID, retiredAt: null }, select: {
    id: true, sku: true, barcode: true, price: true, pixPrice: true, priceAuthority: true, publicationHoldReason: true, catalogVersion: true,
  } });
  const localByCode = new Map<string, typeof products>();
  for (const product of products) {
    for (const code of new Set([product.sku?.trim(), product.barcode?.trim()].filter((value): value is string => !!value))) {
      localByCode.set(code, [...(localByCode.get(code) ?? []), product]);
    }
  }
  const sourceCodes = new Map<string, Set<string>>();
  for (const row of rows) for (const code of [row.codigo_barras?.trim(), row.codigo_interno?.trim()]) {
    if (code) sourceCodes.set(code, (sourceCodes.get(code) ?? new Set<string>()).add(row.id));
  }
  const entries: PricePlanEntry[] = [], excluded: PricePlan['excluded'] = [];
  const used = new Set<string>(), seenIds = new Set<string>();
  let services = 0, dual = 0, single = 0;
  for (const row of rows) {
    const code = row.codigo_barras?.trim() ?? '';
    if (!row.id || seenIds.has(row.id)) throw new Error('CSV_ID_DUPLICATE');
    seenIds.add(row.id);
    if (row.unid?.trim().toUpperCase() === 'SV' || row.controle_estoque?.trim() === '-1') { services++; excluded.push({ smbId: row.id, code: 'SERVICE' }); continue; }
    if (!/^(0|[1-9]\d{0,7})\.\d{2}$/.test(row.preco_venda) ||
        !/^(0|[1-9]\d{0,7})\.\d{2}$/.test(row.preco_venda_2)) {
      throw new Error('CSV_PRICE_FORMAT_INVALID');
    }
    let after: PricePair;
    try { after = smbPair(row.preco_venda, row.preco_venda_2); }
    catch { excluded.push({ smbId: row.id, code: 'PRICE_INVALID' }); continue; }
    if (after.pixPrice) dual++; else single++;
    if (FIRST_LOAD_REVIEW.has(row.id)) { excluded.push({ smbId: row.id, code: 'FIRST_LOAD_REVIEW' }); continue; }
    const codes = [code, row.codigo_interno?.trim()].filter((value): value is string => !!value);
    if (codes.some(value => (sourceCodes.get(value)?.size ?? 0) > 1)) { excluded.push({ smbId: row.id, code: 'SOURCE_CODE_AMBIGUOUS' }); continue; }
    const matches = new Map(codes.flatMap(value => (localByCode.get(value) ?? []).map(product => [product.id, product] as const)));
    if (matches.size !== 1) { excluded.push({ smbId: row.id, code: matches.size ? 'LOCAL_CODE_AMBIGUOUS' : 'NOT_IN_CATALOG' }); continue; }
    const product = [...matches.values()][0];
    if (used.has(product.id)) { excluded.push({ smbId: row.id, code: 'LOCAL_PRODUCT_REPEATED' }); continue; }
    used.add(product.id);
    if (product.priceAuthority === ProductPriceAuthority.MANUAL && !overrideSet.has(row.id)) {
      excluded.push({ smbId: row.id, code: 'MANUAL_PROTECTED' }); continue;
    }
    const matchedCode = codes.find(value => localByCode.get(value)?.some(candidate => candidate.id === product.id))!;
    entries.push({ smbId: row.id, productId: product.id, code: matchedCode, version: product.catalogVersion,
      before: { price: product.price.toFixed(2), pixPrice: product.pixPrice?.toFixed(2) ?? null },
      beforeAuthority: product.priceAuthority, beforeHold: product.publicationHoldReason,
      afterHold: row.preco_venda_2 === '0.00' ? 'MISSING_SMB_SECOND_PRICE' : null,
      after, overrideManual: product.priceAuthority === ProductPriceAuthority.MANUAL });
  }
  entries.sort((a, b) => a.productId.localeCompare(b.productId));
  if (entries.length > 1_000) throw new Error('PRICE_PLAN_TOO_LARGE');
  const plan: PricePlan = { schemaVersion: 1, ruleVersion: RULE_VERSION, policyFingerprint: POLICY_FINGERPRINT,
    encoding, operationId: randomUUID(), lojaID, actorId,
    fileHash: createHash('sha256').update(bytes).digest('hex'), issuedAt: Date.now(), expiresAt: Date.now() + 600_000,
    entries, excluded, counts: { total: rows.length, services, dual, single, candidates: entries.length } };
  return { plan, token: encode(plan) };
}
