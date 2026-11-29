import { Search } from 'lucide-react';
import type { CapturedEvent } from '../types';

interface EventListProps {
  events: CapturedEvent[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  search: string;
  onSearchChange: (val: string) => void;
  jsonPath: string;
  onJsonPathChange: (val: string) => void;
  methodFilter: string;
  onMethodFilterChange: (val: string) => void;
  statusFilter: string;
  onStatusFilterChange: (val: string) => void;
}

const METHOD_COLORS: Record<string, string> = {
  POST: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  GET: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  PUT: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  PATCH: 'bg-purple-500/15 text-purple-300 border-purple-500/30',
  DELETE: 'bg-rose-500/15 text-rose-300 border-rose-500/30'
};

function statusBadge(status: number | null) {
  if (status === null) return null;
  const cls =
    status >= 200 && status < 300
      ? 'text-emerald-400 bg-emerald-500/10'
      : status >= 400 && status < 500
        ? 'text-amber-400 bg-amber-500/10'
        : 'text-rose-400 bg-rose-500/10';
  return <span className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-medium ${cls}`}>{status}</span>;
}

export function EventList({
  events,
  selectedId,
  onSelect,
  search,
  onSearchChange,
  jsonPath,
  onJsonPathChange,
  methodFilter,
  onMethodFilterChange,
  statusFilter,
  onStatusFilterChange
}: EventListProps) {
  return (
    <aside className="flex h-full w-full flex-col border-r border-slate-800 bg-slate-900/40 md:w-80 lg:w-96">
      <div className="space-y-2 border-b border-slate-800 p-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search path, headers, body..."
            className="w-full rounded-md border border-slate-800 bg-slate-950 py-1.5 pl-8 pr-2.5 text-xs text-slate-200 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
          />
        </div>

        <input
          type="text"
          value={jsonPath}
          onChange={(e) => onJsonPathChange(e.target.value)}
          placeholder="JSON path (e.g. type=checkout.session.completed)"
          className="w-full rounded-md border border-slate-800 bg-slate-950 px-2.5 py-1.5 font-mono text-[11px] text-slate-200 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
        />

        <div className="flex gap-2">
          <select
            value={methodFilter}
            onChange={(e) => onMethodFilterChange(e.target.value)}
            className="flex-1 rounded-md border border-slate-800 bg-slate-950 px-2 py-1 text-xs text-slate-300 focus:border-indigo-500 focus:outline-none"
          >
            <option value="ALL">All Methods</option>
            <option value="POST">POST</option>
            <option value="GET">GET</option>
            <option value="PUT">PUT</option>
            <option value="PATCH">PATCH</option>
            <option value="DELETE">DELETE</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => onStatusFilterChange(e.target.value)}
            className="flex-1 rounded-md border border-slate-800 bg-slate-950 px-2 py-1 text-xs text-slate-300 focus:border-indigo-500 focus:outline-none"
          >
            <option value="ALL">All Statuses</option>
            <option value="unreplayed">Unreplayed</option>
            <option value="2xx">2xx Success</option>
            <option value="4xx">4xx Client Err</option>
            <option value="5xx">5xx Server Err</option>
            <option value="error">Network Error</option>
          </select>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-slate-800/70">
        {events.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            No webhooks captured yet. Send a request to <code className="text-indigo-400">/hook</code> or click{' '}
            <span className="text-slate-300">Simulate Webhook</span>.
          </div>
        ) : (
          events.map((ev) => {
            const active = ev.id === selectedId;
            const methodCls = METHOD_COLORS[ev.method] || 'bg-slate-800 text-slate-300 border-slate-700';
            return (
              <button
                key={ev.id}
                onClick={() => onSelect(ev.id)}
                className={`w-full px-3 py-2.5 text-left transition ${
                  active ? 'bg-indigo-500/10 border-l-2 border-l-indigo-500' : 'hover:bg-slate-800/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${methodCls}`}>
                      {ev.method}
                    </span>
                    <span className="truncate font-mono text-xs text-slate-200">{ev.path}</span>
                  </div>
                  {statusBadge(ev.lastStatus)}
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500">
                  <span>{new Date(ev.createdAt).toLocaleTimeString()}</span>
                  <div className="flex items-center gap-2 font-mono">
                    {ev.lastLatencyMs !== null && <span>{ev.lastLatencyMs}ms</span>}
                    {ev.replayCount > 0 && <span>{ev.replayCount}x</span>}
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}
