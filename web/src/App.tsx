import { useCallback, useEffect, useState } from 'react';
import { EventList } from './components/EventList';
import { PayloadEditor } from './components/PayloadEditor';
import { ResponseViewer } from './components/ResponseViewer';
import { TopBar } from './components/TopBar';
import { useWebSocket } from './hooks/useWebSocket';
import type { CapturedEvent, ServerConfig, WsMessage } from './types';

export function App() {
  const [events, setEvents] = useState<CapturedEvent[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<CapturedEvent | null>(null);

  const [editedBody, setEditedBody] = useState('');
  const [editedHeaders, setEditedHeaders] = useState<Record<string, string>>({});

  const [search, setSearch] = useState('');
  const [jsonPath, setJsonPath] = useState('');
  const [methodFilter, setMethodFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');

  const [forwardUrl, setForwardUrl] = useState('');
  const [targetUrl, setTargetUrl] = useState('http://localhost:3000/api/webhook');
  const [autoRetry, setAutoRetry] = useState(true);
  const [replaying, setReplaying] = useState(false);

  const fetchEvents = useCallback(async () => {
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    if (jsonPath) params.set('jsonPath', jsonPath);
    if (methodFilter !== 'ALL') params.set('method', methodFilter);
    if (statusFilter !== 'ALL') params.set('status', statusFilter);

    const res = await fetch(`/__api/events?${params.toString()}`);
    if (!res.ok) return;
    const data = (await res.json()) as { events: CapturedEvent[] };
    setEvents(data.events);
  }, [search, jsonPath, methodFilter, statusFilter]);

  const fetchDetail = useCallback(async (id: string) => {
    const res = await fetch(`/__api/events/${id}`);
    if (!res.ok) return;
    const data = (await res.json()) as { event: CapturedEvent };
    setSelectedEvent(data.event);
    setEditedBody(data.event.rawBody);
    setEditedHeaders(data.event.headers);
  }, []);

  useEffect(() => {
    void fetch('/__api/config')
      .then((r) => r.json())
      .then((cfg: ServerConfig) => {
        if (cfg.forwardUrl) {
          setForwardUrl(cfg.forwardUrl);
          setTargetUrl(cfg.forwardUrl);
        }
        setAutoRetry(cfg.autoRetry);
      });
  }, []);

  useEffect(() => {
    void fetchEvents();
  }, [fetchEvents]);

  useEffect(() => {
    if (selectedId) {
      void fetchDetail(selectedId);
    } else {
      setSelectedEvent(null);
    }
  }, [selectedId, fetchDetail]);

  const handleWsMessage = useCallback(
    (msg: WsMessage) => {
      if (msg.type === 'event:captured') {
        void fetchEvents();
        setSelectedId((prev) => prev ?? msg.payload.id);
      } else if (msg.type === 'replay:attempt' || msg.type === 'replay:complete') {
        void fetchEvents();
        if (selectedId) {
          void fetchDetail(selectedId);
        }
      } else if (msg.type === 'events:cleared') {
        setEvents([]);
        setSelectedId(null);
        setSelectedEvent(null);
      }
    },
    [fetchEvents, fetchDetail, selectedId]
  );

  const { connected } = useWebSocket(handleWsMessage);

  const handleSaveForwardUrl = async (url: string) => {
    const res = await fetch('/__api/config', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ forwardUrl: url || null })
    });
    if (res.ok) {
      const cfg = (await res.json()) as ServerConfig;
      setForwardUrl(cfg.forwardUrl || '');
      if (cfg.forwardUrl) setTargetUrl(cfg.forwardUrl);
    }
  };

  const handleSimulate = async (provider: 'stripe' | 'github' | 'slack' | 'shopify') => {
    const res = await fetch('/__api/simulate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider })
    });
    if (res.ok) {
      const data = (await res.json()) as { event: CapturedEvent };
      setSelectedId(data.event.id);
      await fetchEvents();
    }
  };

  const handleClearAll = async () => {
    await fetch('/__api/events', { method: 'DELETE' });
    setEvents([]);
    setSelectedId(null);
    setSelectedEvent(null);
  };

  const handleReplay = async () => {
    if (!selectedEvent || !targetUrl.trim()) return;
    setReplaying(true);
    try {
      await fetch(`/__api/events/${selectedEvent.id}/replay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetUrl,
          body: editedBody,
          headers: editedHeaders,
          autoRetry
        })
      });
      await fetchDetail(selectedEvent.id);
      await fetchEvents();
    } finally {
      setReplaying(false);
    }
  };

  const captureUrl = `${window.location.origin}/hook`;

  return (
    <div className="flex h-screen flex-col bg-slate-950 text-slate-100">
      <TopBar
        connected={connected}
        captureUrl={captureUrl}
        forwardUrl={forwardUrl}
        onSaveForwardUrl={(url) => void handleSaveForwardUrl(url)}
        onSimulate={(p) => void handleSimulate(p)}
        onClearAll={() => void handleClearAll()}
        eventCount={events.length}
      />

      <main className="flex flex-1 overflow-hidden">
        <EventList
          events={events}
          selectedId={selectedId}
          onSelect={setSelectedId}
          search={search}
          onSearchChange={setSearch}
          jsonPath={jsonPath}
          onJsonPathChange={setJsonPath}
          methodFilter={methodFilter}
          onMethodFilterChange={setMethodFilter}
          statusFilter={statusFilter}
          onStatusFilterChange={setStatusFilter}
        />

        <section className="flex flex-1 flex-col overflow-hidden">
          {!selectedEvent ? (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
              <div className="max-w-md space-y-2">
                <h2 className="text-base font-semibold text-slate-200">Ready to Capture Webhooks</h2>
                <p className="text-xs leading-relaxed text-slate-400">
                  Point Stripe, GitHub, Shopify, or n8n to{' '}
                  <code className="rounded bg-slate-900 px-1.5 py-0.5 text-indigo-300">{captureUrl}</code>, or use{' '}
                  <span className="font-medium text-slate-200">Simulate Webhook</span> in the top bar to test payload
                  editing, HMAC verification, and exponential backoff replay.
                </p>
              </div>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900/30 px-4 py-2 text-xs">
                <div className="flex items-center gap-2 font-mono">
                  <span className="font-semibold text-emerald-400">{selectedEvent.method}</span>
                  <span className="text-slate-200">{selectedEvent.path}</span>
                  <span className="text-slate-500">({selectedEvent.id})</span>
                </div>
                <span className="text-[11px] text-slate-400">
                  Captured {new Date(selectedEvent.createdAt).toLocaleString()}
                </span>
              </div>

              <PayloadEditor
                event={selectedEvent}
                editedBody={editedBody}
                onChangeBody={setEditedBody}
                editedHeaders={editedHeaders}
                onChangeHeaders={setEditedHeaders}
                onResetEdits={() => {
                  setEditedBody(selectedEvent.rawBody);
                  setEditedHeaders(selectedEvent.headers);
                }}
                targetUrl={targetUrl}
              />

              <ResponseViewer
                targetUrl={targetUrl}
                onChangeTargetUrl={setTargetUrl}
                autoRetry={autoRetry}
                onToggleAutoRetry={setAutoRetry}
                onReplay={() => void handleReplay()}
                replaying={replaying}
                attempts={selectedEvent.replays || []}
              />
            </>
          )}
        </section>
      </main>
    </div>
  );
}
export default App;
