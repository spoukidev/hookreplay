import { Play, RefreshCw } from 'lucide-react';
import type { ReplayAttempt } from '../types';

interface ResponseViewerProps {
  targetUrl: string;
  onChangeTargetUrl: (val: string) => void;
  autoRetry: boolean;
  onToggleAutoRetry: (val: boolean) => void;
  onReplay: () => void;
  replaying: boolean;
  attempts: ReplayAttempt[];
}

export function ResponseViewer({
  targetUrl,
  onChangeTargetUrl,
  autoRetry,
  onToggleAutoRetry,
  onReplay,
  replaying,
  attempts
}: ResponseViewerProps) {
  const latest = attempts[0] || null;

  return (
    <div className="flex h-72 flex-col bg-slate-950/60">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/70 px-4 py-2.5">
        <div className="flex flex-1 items-center gap-2 min-w-[240px]">
          <span className="text-xs font-medium text-slate-400">Replay Target:</span>
          <input
            type="text"
            value={targetUrl}
            onChange={(e) => onChangeTargetUrl(e.target.value)}
            placeholder="http://localhost:3000/api/webhook"
            className="flex-1 rounded-md border border-slate-800 bg-slate-950 px-2.5 py-1 font-mono text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-3">
          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={autoRetry}
              onChange={(e) => onToggleAutoRetry(e.target.checked)}
              className="rounded border-slate-700 bg-slate-900 text-indigo-500"
            />
            <span>Auto-Retry (Backoff + Jitter)</span>
          </label>

          <button
            onClick={onReplay}
            disabled={replaying || !targetUrl.trim()}
            className="flex items-center gap-1.5 rounded-md bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            {replaying ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            {replaying ? 'Replaying...' : 'Replay Now'}
          </button>
        </div>
      </div>

      <div className="flex flex-1 overflow-hidden">
        <div className="w-64 shrink-0 overflow-y-auto border-r border-slate-800 p-2.5 space-y-1.5">
          <div className="px-1 text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Attempt History ({attempts.length})
          </div>
          {attempts.length === 0 ? (
            <p className="px-1 text-xs text-slate-500">No replay attempts yet.</p>
          ) : (
            attempts.map((a) => (
              <div key={a.id} className="rounded border border-slate-800 bg-slate-900/70 p-2 text-[11px]">
                <div className="flex items-center justify-between font-mono">
                  <span
                    className={`font-semibold ${
                      a.responseStatus && a.responseStatus < 300 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {a.responseStatus ?? 'ERR'}
                  </span>
                  <span className="text-slate-400">{a.latencyMs}ms</span>
                </div>
                <div className="mt-1 flex items-center justify-between text-[10px] text-slate-500">
                  <span>Attempt #{a.attemptNumber}</span>
                  {a.backoffDelayMs > 0 && <span>+{a.backoffDelayMs}ms backoff</span>}
                </div>
              </div>
            ))
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-3 font-mono text-xs">
          {!latest ? (
            <div className="text-slate-500">Click Replay Now to forward this webhook and inspect the response.</div>
          ) : latest.errorMessage ? (
            <div className="rounded border border-rose-500/30 bg-rose-500/10 p-3 text-rose-300">
              Connection Error: {latest.errorMessage}
            </div>
          ) : (
            <div className="space-y-2">
              <div className="text-[11px] text-slate-400">
                HTTP {latest.responseStatus} • {latest.latencyMs}ms • {latest.targetUrl}
              </div>
              <pre className="whitespace-pre-wrap break-words rounded border border-slate-800 bg-slate-950 p-3 text-slate-200">
                {latest.responseBody || '(empty response body)'}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
