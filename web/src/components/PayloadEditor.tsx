import { useMemo, useState } from 'react';
import { Check, Copy, KeyRound, Plus, RotateCcw, ShieldAlert, ShieldCheck, Trash2 } from 'lucide-react';
import type { CapturedEvent, HmacProvider, HmacVerifyResult } from '../types';

interface PayloadEditorProps {
  event: CapturedEvent;
  editedBody: string;
  onChangeBody: (val: string) => void;
  editedHeaders: Record<string, string>;
  onChangeHeaders: (headers: Record<string, string>) => void;
  onResetEdits: () => void;
  targetUrl: string;
}

const HOP_BY_HOP = new Set([
  'host',
  'content-length',
  'connection',
  'keep-alive',
  'transfer-encoding',
  'upgrade'
]);

export function PayloadEditor({
  event,
  editedBody,
  onChangeBody,
  editedHeaders,
  onChangeHeaders,
  onResetEdits,
  targetUrl
}: PayloadEditorProps) {
  const [tab, setTab] = useState<'body' | 'headers' | 'query' | 'hmac' | 'export'>('body');
  const [provider, setProvider] = useState<HmacProvider>('stripe');
  const [secret, setSecret] = useState('whsec_test_secret_12345');
  const [customHeader, setCustomHeader] = useState('x-webhook-signature');
  const [verifyResult, setVerifyResult] = useState<HmacVerifyResult | null>(null);
  const [curlText, setCurlText] = useState('');
  const [n8nText, setN8nText] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [newHeaderKey, setNewHeaderKey] = useState('');
  const [newHeaderVal, setNewHeaderVal] = useState('');

  const jsonValidation = useMemo(() => {
    if (!editedBody.trim()) return { valid: true, error: null };
    try {
      JSON.parse(editedBody);
      return { valid: true, error: null };
    } catch (err) {
      return { valid: false, error: err instanceof Error ? err.message : 'Invalid JSON' };
    }
  }, [editedBody]);

  const isDirty =
    editedBody !== event.rawBody || JSON.stringify(editedHeaders) !== JSON.stringify(event.headers);

  const handleFormatJson = () => {
    try {
      const parsed = JSON.parse(editedBody);
      onChangeBody(JSON.stringify(parsed, null, 2));
    } catch {
      // ignore invalid JSON
    }
  };

  const handleVerifyHmac = async () => {
    const res = await fetch(`/__api/events/${event.id}/verify-hmac`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider,
        secret,
        customHeader,
        body: editedBody,
        headers: editedHeaders
      })
    });
    const data = (await res.json()) as HmacVerifyResult;
    setVerifyResult(data);
  };

  const handleResignBody = async () => {
    const res = await fetch(`/__api/events/${event.id}/sign-hmac`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider, secret, customHeader, body: editedBody })
    });
    if (!res.ok) return;
    const data = (await res.json()) as { headers: Record<string, string> };
    onChangeHeaders({ ...editedHeaders, ...data.headers });
    setVerifyResult(null);
  };

  const loadExports = async () => {
    const [curlRes, n8nRes] = await Promise.all([
      fetch(`/__api/events/${event.id}/export?format=curl&targetUrl=${encodeURIComponent(targetUrl)}`),
      fetch(`/__api/events/${event.id}/export?format=n8n&targetUrl=${encodeURIComponent(targetUrl)}`)
    ]);
    const curlJson = (await curlRes.json()) as { command: string };
    const n8nJson = (await n8nRes.json()) as { node: unknown };
    setCurlText(curlJson.command);
    setN8nText(JSON.stringify(n8nJson.node, null, 2));
  };

  const copyText = async (key: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  return (
    <div className="flex flex-1 flex-col overflow-hidden border-b border-slate-800">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/60 px-4 py-2">
        <div className="flex items-center gap-1">
          {(['body', 'headers', 'query', 'hmac', 'export'] as const).map((t) => (
            <button
              key={t}
              onClick={() => {
                setTab(t);
                if (t === 'export') void loadExports();
              }}
              className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition ${
                tab === t
                  ? 'bg-indigo-500/20 text-indigo-300 ring-1 ring-indigo-500/40'
                  : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
              }`}
            >
              {t === 'hmac' ? 'HMAC Verify' : t}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {isDirty && (
            <button
              onClick={onResetEdits}
              className="flex items-center gap-1 rounded border border-slate-700 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
            >
              <RotateCcw className="h-3 w-3" />
              Reset Edits
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4">
        {tab === 'body' && (
          <div className="flex h-full flex-col gap-2">
            <div className="flex items-center justify-between text-xs">
              <div className="flex items-center gap-2">
                <span className="text-slate-400">Raw Body Editor</span>
                {jsonValidation.valid ? (
                  <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[11px] text-emerald-400">
                    Valid JSON / Raw
                  </span>
                ) : (
                  <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[11px] text-amber-300">
                    Non-JSON / Raw ({jsonValidation.error})
                  </span>
                )}
              </div>
              <button
                onClick={handleFormatJson}
                disabled={!jsonValidation.valid}
                className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-slate-700 disabled:opacity-40"
              >
                Pretty Print
              </button>
            </div>
            <textarea
              value={editedBody}
              onChange={(e) => onChangeBody(e.target.value)}
              spellCheck={false}
              className="min-h-[220px] flex-1 resize-none rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-xs leading-relaxed text-slate-200 focus:border-indigo-500 focus:outline-none"
            />
          </div>
        )}

        {tab === 'headers' && (
          <div className="space-y-3">
            <div className="flex gap-2">
              <input
                type="text"
                placeholder="Header name"
                value={newHeaderKey}
                onChange={(e) => setNewHeaderKey(e.target.value)}
                className="w-48 rounded border border-slate-800 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
              />
              <input
                type="text"
                placeholder="Header value"
                value={newHeaderVal}
                onChange={(e) => setNewHeaderVal(e.target.value)}
                className="flex-1 rounded border border-slate-800 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
              />
              <button
                onClick={() => {
                  if (!newHeaderKey.trim()) return;
                  onChangeHeaders({ ...editedHeaders, [newHeaderKey.trim()]: newHeaderVal });
                  setNewHeaderKey('');
                  setNewHeaderVal('');
                }}
                className="flex items-center gap-1 rounded bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
              >
                <Plus className="h-3.5 w-3.5" /> Add
              </button>
            </div>

            <div className="divide-y divide-slate-800 rounded-lg border border-slate-800 bg-slate-950">
              {Object.entries(editedHeaders).map(([k, v]) => {
                const isHop = HOP_BY_HOP.has(k.toLowerCase());
                return (
                  <div key={k} className="flex items-center gap-2 px-3 py-2 text-xs">
                    <div className="flex w-52 shrink-0 items-center gap-1.5 font-mono text-indigo-300">
                      <span className="truncate">{k}</span>
                      {isHop && (
                        <span
                          className="rounded bg-slate-800 px-1 py-0.5 text-[9px] text-slate-400"
                          title="Stripped automatically on replay"
                        >
                          stripped
                        </span>
                      )}
                    </div>
                    <input
                      type="text"
                      value={v}
                      onChange={(e) => onChangeHeaders({ ...editedHeaders, [k]: e.target.value })}
                      className="flex-1 rounded border border-transparent bg-transparent px-1.5 py-0.5 font-mono text-slate-200 focus:border-slate-700 focus:bg-slate-900 focus:outline-none"
                    />
                    <button
                      onClick={() => {
                        const next = { ...editedHeaders };
                        delete next[k];
                        onChangeHeaders(next);
                      }}
                      className="text-slate-500 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {tab === 'query' && (
          <div className="rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-xs">
            {Object.keys(event.query).length === 0 ? (
              <p className="text-slate-500">No query parameters on this request.</p>
            ) : (
              <pre className="text-slate-200">{JSON.stringify(event.query, null, 2)}</pre>
            )}
          </div>
        )}

        {tab === 'hmac' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Provider</label>
                <select
                  value={provider}
                  onChange={(e) => setProvider(e.target.value as HmacProvider)}
                  className="w-full rounded-md border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
                >
                  <option value="stripe">Stripe (Stripe-Signature)</option>
                  <option value="github">GitHub (X-Hub-Signature-256)</option>
                  <option value="slack">Slack (X-Slack-Signature)</option>
                  <option value="custom">Custom HMAC-SHA256</option>
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="mb-1 block text-[11px] text-slate-400">Signing Secret</label>
                <input
                  type="text"
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  className="w-full rounded-md border border-slate-800 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-200"
                />
              </div>
            </div>

            {provider === 'custom' && (
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Signature Header Name</label>
                <input
                  type="text"
                  value={customHeader}
                  onChange={(e) => setCustomHeader(e.target.value)}
                  className="w-full rounded-md border border-slate-800 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-200"
                />
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => void handleVerifyHmac()}
                className="flex items-center gap-1.5 rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
              >
                <KeyRound className="h-3.5 w-3.5" />
                Verify Against Exact Raw Body
              </button>
              <button
                onClick={() => void handleResignBody()}
                className="rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                Re-Sign Edited Body & Update Header
              </button>
            </div>

            {verifyResult && (
              <div
                className={`rounded-lg border p-3 text-xs ${
                  verifyResult.valid
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                    : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                }`}
              >
                <div className="flex items-center gap-2 font-semibold">
                  {verifyResult.valid ? (
                    <ShieldCheck className="h-4 w-4 text-emerald-400" />
                  ) : (
                    <ShieldAlert className="h-4 w-4 text-rose-400" />
                  )}
                  <span>{verifyResult.reason}</span>
                </div>
                {verifyResult.expectedSignature && (
                  <div className="mt-2 font-mono text-[11px] opacity-80 break-all">
                    Expected: {verifyResult.expectedSignature}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {tab === 'export' && (
          <div className="space-y-4">
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-xs font-medium text-slate-300">cURL Command</span>
                <button
                  onClick={() => void copyText('curl', curlText)}
                  className="flex items-center gap-1 text-xs text-indigo-400 hover:text-indigo-300"
                >
                  {copiedKey === 'curl' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedKey === 'curl' ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] text-slate-200">
                {curlText || 'Loading...'}
              </pre>
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-xs font-medium text-slate-300">n8n HTTP Request Node JSON</span>
                <button
                  onClick={() => void copyText('n8n', n8nText)}
                  className="flex items-center gap-1 text-xs text-indigo-400 hover:text-indigo-300"
                >
                  {copiedKey === 'n8n' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedKey === 'n8n' ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] text-slate-200">
                {n8nText || 'Loading...'}
              </pre>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
