import { useState } from 'react';
import { Check, Copy, Radio, Sparkles, Trash2, Webhook } from 'lucide-react';

interface TopBarProps {
  connected: boolean;
  captureUrl: string;
  forwardUrl: string;
  onSaveForwardUrl: (url: string) => void;
  onSimulate: (provider: 'stripe' | 'github' | 'slack' | 'shopify') => void;
  onClearAll: () => void;
  eventCount: number;
}

export function TopBar({
  connected,
  captureUrl,
  forwardUrl,
  onSaveForwardUrl,
  onSimulate,
  onClearAll,
  eventCount
}: TopBarProps) {
  const [copied, setCopied] = useState(false);
  const [draftForward, setDraftForward] = useState(forwardUrl);
  const [simMenuOpen, setSimMenuOpen] = useState(false);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(captureUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-900/80 px-4 py-2.5 backdrop-blur">
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-500/20 text-indigo-400 ring-1 ring-indigo-500/40">
            <Webhook className="h-4 w-4" />
          </div>
          <div>
            <h1 className="text-sm font-semibold tracking-tight text-slate-100">HookReplay</h1>
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <Radio className={`h-3 w-3 ${connected ? 'text-emerald-400' : 'text-amber-400'}`} />
              <span>{connected ? 'Live WebSocket' : 'Reconnecting...'}</span>
              <span className="text-slate-600">•</span>
              <span>{eventCount} captured</span>
            </div>
          </div>
        </div>

        <div className="hidden items-center gap-1.5 rounded-md border border-slate-800 bg-slate-950 px-2.5 py-1 text-xs md:flex">
          <span className="text-slate-400">Capture:</span>
          <code className="font-mono text-indigo-300">{captureUrl}</code>
          <button
            onClick={handleCopy}
            className="ml-1 rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            title="Copy capture URL"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSaveForwardUrl(draftForward);
          }}
          className="flex items-center gap-1.5"
        >
          <input
            type="text"
            value={draftForward}
            onChange={(e) => setDraftForward(e.target.value)}
            placeholder="Auto-forward URL (optional)"
            className="w-56 rounded-md border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
          />
          <button
            type="submit"
            className="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            Set Forward
          </button>
        </form>

        <div className="relative">
          <button
            onClick={() => setSimMenuOpen((v) => !v)}
            className="flex items-center gap-1.5 rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Simulate Webhook
          </button>
          {simMenuOpen && (
            <div className="absolute right-0 z-20 mt-1.5 w-44 rounded-lg border border-slate-800 bg-slate-900 p-1 shadow-xl">
              {(['stripe', 'github', 'slack', 'shopify'] as const).map((provider) => (
                <button
                  key={provider}
                  onClick={() => {
                    onSimulate(provider);
                    setSimMenuOpen(false);
                  }}
                  className="block w-full rounded-md px-3 py-1.5 text-left text-xs capitalize text-slate-200 hover:bg-slate-800"
                >
                  {provider} Event (Signed)
                </button>
              ))}
            </div>
          )}
        </div>

        <button
          onClick={onClearAll}
          disabled={eventCount === 0}
          className="flex items-center gap-1 rounded-md border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300 disabled:opacity-40"
        >
          <Trash2 className="h-3.5 w-3.5" />
          Clear
        </button>
      </div>
    </header>
  );
}
