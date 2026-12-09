"use client";

import { useEffect, useState } from 'react';

type Entry = { smbId: string; productId: string; before: { price: string; pixPrice: string | null }; after: { price: string; pixPrice: string | null }; beforeAuthority: string; beforeHold: string | null; afterHold: string | null };
type Preview = { token: string; plan: { operationId: string; fileHash: string; expiresAt: number; counts: { total: number; services: number; dual: number; single: number; candidates: number }; entries: Entry[]; excluded: Array<{ smbId: string; code: string }> } };
type Progress = { id: string; status: string; nextChunk: number; chunkCount: number; changed: number };

export function SmbPriceImportPanel() {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [encoding, setEncoding] = useState<'utf-8' | 'windows-1252'>('utf-8');
  const [file, setFile] = useState<File | null>(null);
  const [history, setHistory] = useState<Progress[]>([]);
  const [manualOverrides, setManualOverrides] = useState<string[]>([]);
  const [selectionDirty, setSelectionDirty] = useState(false);

  useEffect(() => {
    void fetch('/api/admin/products/import-smb-csv', { cache: 'no-store' })
      .then(response => response.ok ? response.json() : [])
      .then(data => setHistory(Array.isArray(data) ? data : []))
      .catch(() => undefined);
  }, [progress?.id, progress?.nextChunk]);

  async function json(response: Response) {
    const body = await response.json();
    if (!response.ok) throw new Error(body.error ?? 'Falha na importação');
    return body;
  }
  async function run(action: () => Promise<void>) {
    setBusy(true); setError(null);
    try { await action(); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Falha na importação'); }
    finally { setBusy(false); }
  }
  const previewFile = () => run(async () => {
    if (!file) return;
    setPreview(null); setProgress(null);
    const response = await fetch('/api/admin/products/import-smb-csv/preview', {
      method: 'POST', headers: { 'Content-Type': 'text/csv', 'x-csv-encoding': encoding,
        ...(manualOverrides.length ? { 'x-manual-overrides': manualOverrides.join(',') } : {}) }, body: file,
    });
    setPreview(await json(response) as Preview);
    setSelectionDirty(false);
  });
  const apply = () => run(async () => {
    if (!preview) return;
    if (Date.now() > preview.plan.expiresAt) throw new Error('Prévia expirada. Gere uma nova prévia antes de aplicar.');
    const response = await fetch('/api/admin/products/import-smb-csv/apply', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: preview.token }),
    });
    setProgress(await json(response) as Progress);
  });
  const next = () => run(async () => {
    if (!progress) return;
    const response = await fetch(`/api/admin/products/import-smb-csv/${encodeURIComponent(progress.id)}`, { method: 'POST' });
    setProgress(await json(response) as Progress);
  });

  return <section className="rounded-2xl border border-catalog-gold/30 bg-catalog-card p-5 space-y-4" aria-labelledby="smb-price-title">
    <h2 id="smb-price-title" className="font-bold text-catalog-gold">Importar condições de preço do SMB</h2>
    <p className="text-xs text-catalog-muted">Condição 1: PIX e boleto. Condição 2: cartão. Serviços, cadastros de teste e códigos ambíguos ficam fora da aplicação.</p>
    <div className="flex flex-wrap gap-3 items-center">
      <input aria-label="Arquivo CSV do SMB" type="file" accept=".csv,text/csv" onChange={event => { setFile(event.target.files?.[0] ?? null); setPreview(null); setManualOverrides([]); }} />
      <select aria-label="Codificação do CSV" value={encoding} onChange={event => setEncoding(event.target.value as typeof encoding)} className="bg-catalog-bg border border-catalog-gold/30 rounded p-2">
        <option value="utf-8">UTF-8</option><option value="windows-1252">Windows-1252</option>
      </select>
      <button type="button" disabled={!file || busy} onClick={previewFile} className="rounded bg-catalog-gold text-black px-4 py-2 disabled:opacity-50">Gerar prévia</button>
    </div>
    {error && <p role="alert" className="text-red-300">{error}</p>}
    {preview && <div className="space-y-3">
      <p className="text-sm">Arquivo: {preview.plan.fileHash}. Linhas: {preview.plan.counts.total}; serviços: {preview.plan.counts.services}; pares: {preview.plan.counts.dual}; únicos: {preview.plan.counts.single}; candidatos: {preview.plan.counts.candidates}; excluídos: {preview.plan.excluded.length}.</p>
      <p className="text-xs text-catalog-muted">Prévia válida até {new Date(preview.plan.expiresAt).toLocaleString('pt-BR')}.</p>
      <details><summary>Alterações e origem anterior ({preview.plan.entries.length})</summary>
        <div className="max-h-64 overflow-auto text-xs font-mono">{preview.plan.entries.map(entry => <p key={entry.productId} className="border-b border-white/10 py-1">{entry.smbId} → {entry.productId}: {entry.before.price}/{entry.before.pixPrice ?? 'único'} ({entry.beforeAuthority}) → {entry.after.price}/{entry.after.pixPrice ?? 'único'}; {entry.afterHold ? 'ocultar da vitrine' : entry.beforeHold ? 'republicar na vitrine' : 'visível'}</p>)}</div>
      </details>
      <details><summary>Excluídos para revisão ({preview.plan.excluded.length})</summary>
        <div className="max-h-64 overflow-auto text-xs font-mono">{preview.plan.excluded.map((entry, index) => <p key={`${entry.smbId}:${index}`}>
          {entry.code === 'MANUAL_PROTECTED' && <label className="mr-2"><input type="checkbox" checked={manualOverrides.includes(entry.smbId)}
            onChange={event => { setManualOverrides(current => event.target.checked ? [...current, entry.smbId] : current.filter(id => id !== entry.smbId)); setSelectionDirty(true); }} /> Substituir manualmente</label>}
          {entry.smbId}: {entry.code}
        </p>)}</div>
      </details>
      {selectionDirty && <button type="button" disabled={busy} onClick={previewFile} className="rounded border border-catalog-gold px-4 py-2">Regerar prévia com seleção manual</button>}
      {!progress && <button type="button" disabled={busy || selectionDirty || !preview.plan.entries.length} onClick={apply} className="rounded bg-catalog-gold text-black px-4 py-2 disabled:opacity-50">Confirmar aplicação local</button>}
    </div>}
    {progress && <div role="status" className="text-sm space-y-2">
      <p>Operação {progress.id}: {progress.status}. Partes {progress.nextChunk}/{progress.chunkCount}; produtos alterados {progress.changed}.</p>
      {progress.nextChunk < progress.chunkCount && <button type="button" disabled={busy} onClick={next} className="rounded bg-catalog-gold text-black px-4 py-2 disabled:opacity-50">Aplicar próxima parte</button>}
    </div>}
    {history.length > 0 && <details><summary>Histórico das minhas importações ({history.length})</summary>
      <div className="max-h-48 overflow-auto text-xs space-y-1">{history.map(item => <p key={item.id}>
        {item.id}: {item.status}, {item.nextChunk}/{item.chunkCount} partes, {item.changed} alterados.
        {item.status === 'RUNNING' && <button type="button" disabled={busy} onClick={() => setProgress(item)} className="ml-2 underline text-catalog-gold">Retomar</button>}
      </p>)}</div>
    </details>}
  </section>;
}
