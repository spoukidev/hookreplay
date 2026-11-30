import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express, { type Request, type Response } from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { exportToCurl, exportToN8nNode } from './exporter.js';
import { signHmac, verifyHmac } from './hmac.js';
import { replayEvent } from './proxy.js';
import { EventStore } from './store.js';
import type { HmacProvider, ServerConfig, WsMessage } from './types.js';

export interface CreateServerOptions {
  port?: number;
  forwardUrl?: string | null;
  autoRetry?: boolean;
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  dbPath?: string;
  staticDir?: string;
}

function normalizeHeaders(rawHeaders: http.IncomingHttpHeaders): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawHeaders)) {
    if (v === undefined) continue;
    out[k] = Array.isArray(v) ? v.join(', ') : String(v);
  }
  return out;
}

/**
 * True when a browser-supplied Origin header points at the same host the request
 * was sent to (the dashboard itself, or the Vite dev proxy). Requests without an
 * Origin header (curl, SDKs, server-to-server webhooks) are allowed.
 */
export function isSameOriginRequest(origin: string | undefined, host: string | undefined): boolean {
  if (origin === undefined) return true;
  if (!host) return false;
  try {
    return new URL(origin).host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

function normalizeQuery(query: Request['query']): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined) continue;
    out[k] = Array.isArray(v) ? v.map(String).join(',') : String(v);
  }
  return out;
}

export async function createHookReplayServer(options: CreateServerOptions = {}) {
  const config: ServerConfig = {
    port: options.port ?? 4000,
    forwardUrl: options.forwardUrl ?? null,
    autoRetry: options.autoRetry ?? false,
    retryConfig: {
      maxRetries: options.maxRetries ?? 3,
      baseDelayMs: options.baseDelayMs ?? 500,
      maxDelayMs: options.maxDelayMs ?? 15000
    },
    dbPath: options.dbPath ?? './hookreplay.db'
  };

  const store = new EventStore(config.dbPath);
  const app = express();
  const httpServer = http.createServer(app);
  // Reject cross-site WebSocket connections so arbitrary web pages open in the
  // user's browser cannot subscribe to captured webhook payloads.
  const wss = new WebSocketServer({
    server: httpServer,
    path: '/__ws',
    verifyClient: ({ req }: { req: http.IncomingMessage }) => isSameOriginRequest(req.headers.origin, req.headers.host)
  });

  const broadcast = (message: WsMessage) => {
    const payload = JSON.stringify(message);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
    }
  };

  // 1. Capture webhook requests on /hook and /hook/* preserving exact raw bytes
  const captureHandler = (req: Request, res: Response) => {
    const rawBuffer = Buffer.isBuffer(req.body)
      ? req.body
      : typeof req.body === 'string'
        ? Buffer.from(req.body, 'utf8')
        : Buffer.alloc(0);

    const headers = normalizeHeaders(req.headers);
    const query = normalizeQuery(req.query);
    const contentType = headers['content-type'] || null;

    const captured = store.saveEvent({
      method: req.method,
      path: req.originalUrl.split('?')[0] || req.path,
      query,
      headers,
      rawBodyBuffer: rawBuffer,
      contentType,
      sourceIp: req.ip || req.socket.remoteAddress || null
    });

    broadcast({ type: 'event:captured', payload: captured });

    if (config.forwardUrl) {
      const targetUrl = config.forwardUrl;
      void replayEvent({
        event: captured,
        targetUrl,
        store,
        autoRetry: config.autoRetry,
        retryConfig: config.retryConfig,
        onAttempt: (attempt) => broadcast({ type: 'replay:attempt', payload: attempt })
      }).then((attempts) => {
        const last = attempts[attempts.length - 1];
        if (last) {
          broadcast({ type: 'replay:complete', payload: { eventId: captured.id, attempt: last } });
        }
      });
    }

    res.status(200).json({
      ok: true,
      capturedId: captured.id,
      forwardedTo: config.forwardUrl
    });
  };

  // Capture endpoints stay open to any origin so browser-based senders can be inspected.
  app.all('/hook', cors(), express.raw({ type: '*/*', limit: '10mb' }), captureHandler);
  app.all('/hook/*', cors(), express.raw({ type: '*/*', limit: '10mb' }), captureHandler);

  // 2. Management JSON API (same-origin only: it can read captured payloads,
  // change the forward URL and trigger outbound requests)
  const apiRouter = express.Router();
  apiRouter.use((req, res, next) => {
    if (!isSameOriginRequest(req.headers.origin, req.headers.host)) {
      res.status(403).json({ error: 'Cross-origin requests to the management API are not allowed' });
      return;
    }
    next();
  });
  apiRouter.use(express.json({ limit: '10mb' }));

  apiRouter.get('/health', (_req, res) => {
    res.json({ ok: true, uptime: process.uptime() });
  });

  apiRouter.get('/config', (_req, res) => {
    res.json(config);
  });

  apiRouter.patch('/config', (req, res) => {
    const body = req.body || {};
    if (body.forwardUrl !== undefined) {
      config.forwardUrl = body.forwardUrl ? String(body.forwardUrl).trim() : null;
    }
    if (typeof body.autoRetry === 'boolean') {
      config.autoRetry = body.autoRetry;
    }
    if (body.retryConfig && typeof body.retryConfig === 'object') {
      if (typeof body.retryConfig.maxRetries === 'number') {
        config.retryConfig.maxRetries = Math.max(0, Math.min(10, body.retryConfig.maxRetries));
      }
      if (typeof body.retryConfig.baseDelayMs === 'number') {
        config.retryConfig.baseDelayMs = Math.max(50, Math.min(10000, body.retryConfig.baseDelayMs));
      }
      if (typeof body.retryConfig.maxDelayMs === 'number') {
        config.retryConfig.maxDelayMs = Math.max(100, Math.min(60000, body.retryConfig.maxDelayMs));
      }
    }
    broadcast({ type: 'config:updated', payload: config });
    res.json(config);
  });

  apiRouter.get('/events', (req, res) => {
    const events = store.listEvents({
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      method: typeof req.query.method === 'string' ? req.query.method : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      jsonPath: typeof req.query.jsonPath === 'string' ? req.query.jsonPath : undefined,
      limit: req.query.limit ? Number(req.query.limit) : 100,
      offset: req.query.offset ? Number(req.query.offset) : 0
    });
    res.json({ events });
  });

  apiRouter.get('/events/:id', (req, res) => {
    const event = store.getEvent(req.params.id);
    if (!event) {
      res.status(404).json({ error: 'Event not found' });
      return;
    }
    res.json({ event });
  });

  apiRouter.delete('/events/:id', (req, res) => {
    const deleted = store.deleteEvent(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Event not found' });
      return;
    }
    res.json({ ok: true });
  });

  apiRouter.delete('/events', (_req, res) => {
    store.clearAll();
    broadcast({ type: 'events:cleared' });
    res.json({ ok: true });
  });

  apiRouter.post('/events/:id/replay', async (req, res) => {
    const event = store.getEvent(req.params.id);
    if (!event) {
      res.status(404).json({ error: 'Event not found' });
      return;
    }
    const targetUrl = String(req.body?.targetUrl || config.forwardUrl || '').trim();
    if (!targetUrl) {
      res.status(400).json({ error: 'targetUrl is required (or set a default forwardUrl)' });
      return;
    }

    const attempts = await replayEvent({
      event,
      targetUrl,
      store,
      methodOverride: req.body?.method ? String(req.body.method) : undefined,
      headersOverride: req.body?.headers && typeof req.body.headers === 'object' ? req.body.headers : undefined,
      bodyOverride: req.body?.body !== undefined ? String(req.body.body) : undefined,
      autoRetry: typeof req.body?.autoRetry === 'boolean' ? req.body.autoRetry : config.autoRetry,
      retryConfig: {
        ...config.retryConfig,
        ...(req.body?.retryConfig || {})
      },
      onAttempt: (attempt) => broadcast({ type: 'replay:attempt', payload: attempt })
    });

    const last = attempts[attempts.length - 1];
    if (last) {
      broadcast({ type: 'replay:complete', payload: { eventId: event.id, attempt: last } });
    }
    res.json({ attempts, latest: last || null });
  });

  apiRouter.post('/events/:id/verify-hmac', (req, res) => {
    const event = store.getEvent(req.params.id);
    if (!event) {
      res.status(404).json({ error: 'Event not found' });
      return;
    }
    const provider = (req.body?.provider || 'stripe') as HmacProvider;
    const secret = String(req.body?.secret || '');
    const customHeader = req.body?.customHeader ? String(req.body.customHeader) : undefined;
    const rawBody = req.body?.body !== undefined ? String(req.body.body) : event.rawBody;
    const headers = req.body?.headers && typeof req.body.headers === 'object' ? req.body.headers : event.headers;

    const result = verifyHmac({ provider, secret, rawBody, headers, customHeader });
    res.json(result);
  });

  apiRouter.post('/events/:id/sign-hmac', (req, res) => {
    const event = store.getEvent(req.params.id);
    if (!event) {
      res.status(404).json({ error: 'Event not found' });
      return;
    }
    const provider = (req.body?.provider || 'stripe') as HmacProvider;
    const secret = String(req.body?.secret || '');
    if (!secret) {
      res.status(400).json({ error: 'secret is required' });
      return;
    }
    const rawBody = req.body?.body !== undefined ? String(req.body.body) : event.rawBody;
    const customHeader = req.body?.customHeader ? String(req.body.customHeader) : undefined;
    const signedHeaders = signHmac({ provider, secret, rawBody, customHeader });
    res.json({ headers: signedHeaders });
  });

  apiRouter.get('/events/:id/export', (req, res) => {
    const event = store.getEvent(req.params.id);
    if (!event) {
      res.status(404).json({ error: 'Event not found' });
      return;
    }
    const format = String(req.query.format || 'curl');
    const targetUrl = String(req.query.targetUrl || config.forwardUrl || 'http://localhost:3000/webhook');

    if (format === 'n8n') {
      res.json({ format: 'n8n', node: exportToN8nNode(event, targetUrl) });
      return;
    }
    res.json({ format: 'curl', command: exportToCurl(event, targetUrl) });
  });

  apiRouter.post('/simulate', (req, res) => {
    const provider = String(req.body?.provider || 'stripe').toLowerCase();
    const secret = String(req.body?.secret || 'whsec_test_secret_12345');
    const nowId = Math.random().toString(36).slice(2, 10);

    let hookPath = '/hook/stripe';
    let payload: Record<string, unknown>;
    let sigHeaders: Record<string, string> = {};

    if (provider === 'github') {
      hookPath = '/hook/github';
      payload = {
        action: 'opened',
        number: 142,
        repository: { full_name: 'acme/n8n-production-workflows' },
        sender: { login: 'octocat' }
      };
      const raw = JSON.stringify(payload);
      sigHeaders = {
        'x-github-event': 'pull_request',
        'x-github-delivery': `gh_${nowId}`,
        ...signHmac({ provider: 'github', secret, rawBody: raw })
      };
    } else if (provider === 'slack') {
      hookPath = '/hook/slack';
      payload = {
        type: 'event_callback',
        team_id: 'T01928374',
        event: { type: 'app_mention', user: 'U09876', text: 'Deploy workflow check' }
      };
      const raw = JSON.stringify(payload);
      sigHeaders = signHmac({ provider: 'slack', secret, rawBody: raw });
    } else if (provider === 'shopify') {
      hookPath = '/hook/shopify';
      payload = {
        id: 88219044,
        order_number: 1042,
        total_price: '249.00',
        currency: 'USD',
        email: 'buyer@enterprise.example',
        financial_status: 'paid'
      };
      const raw = JSON.stringify(payload);
      sigHeaders = {
        'x-shopify-topic': 'orders/paid',
        ...signHmac({ provider: 'custom', secret, rawBody: raw, customHeader: 'x-shopify-hmac-sha256' })
      };
    } else {
      payload = {
        id: `evt_sim_${nowId}`,
        object: 'event',
        type: 'checkout.session.completed',
        data: {
          object: {
            id: `cs_test_${nowId}`,
            customer_email: 'billing@acmerobotics.example',
            amount_total: 19900,
            currency: 'usd',
            payment_status: 'paid'
          }
        }
      };
      const raw = JSON.stringify(payload);
      sigHeaders = signHmac({ provider: 'stripe', secret, rawBody: raw });
    }

    const rawBodyStr = JSON.stringify(payload);
    const captured = store.saveEvent({
      method: 'POST',
      path: hookPath,
      query: { simulated: 'true' },
      headers: {
        'content-type': 'application/json',
        'user-agent': `HookReplay-Simulator/${provider}`,
        ...sigHeaders
      },
      rawBodyBuffer: Buffer.from(rawBodyStr, 'utf8'),
      contentType: 'application/json',
      sourceIp: '127.0.0.1'
    });

    broadcast({ type: 'event:captured', payload: captured });
    res.status(201).json({ event: captured, testSecret: secret });
  });

  app.use('/__api', apiRouter);

  // 3. Static React dashboard in production
  const defaultStaticDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');
  const staticDir = options.staticDir ?? defaultStaticDir;
  if (fs.existsSync(staticDir)) {
    app.use(express.static(staticDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/hook') || req.path.startsWith('/__api') || req.path.startsWith('/__ws')) {
        next();
        return;
      }
      res.sendFile(path.join(staticDir, 'index.html'));
    });
  }

  await new Promise<void>((resolve) => {
    httpServer.listen(config.port, () => resolve());
  });

  const address = httpServer.address();
  const actualPort = typeof address === 'object' && address ? address.port : config.port;
  config.port = actualPort;

  const close = async () => {
    for (const client of wss.clients) {
      client.terminate();
    }
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    httpServer.closeAllConnections?.();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    store.close();
  };

  return { app, server: httpServer, wss, store, config, port: actualPort, close };
}
