import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { verifyHmac, signHmac } from '../src/hmac.js';
import { calculateBackoffDelay, executeWithRetry, sanitizeRetryConfig } from '../src/retry.js';
import { stripHopByHopHeaders } from '../src/proxy.js';
import { exportToCurl, exportToN8nNode } from '../src/exporter.js';
import { EventStore } from '../src/store.js';
import { createHookReplayServer, isSameOriginRequest } from '../src/server.js';

test('HMAC verification and signing works for Stripe, GitHub, and Slack on exact raw bytes', () => {
  const rawBody = '{"id":"evt_1","amount":2000,  "spacing":"preserved"}';

  const stripeSecret = 'whsec_test_stripe';
  const stripeHeaders = signHmac({ provider: 'stripe', secret: stripeSecret, rawBody, timestamp: 1700000000 });
  assert.equal(verifyHmac({ provider: 'stripe', secret: stripeSecret, rawBody, headers: stripeHeaders }).valid, true);
  assert.equal(
    verifyHmac({
      provider: 'stripe',
      secret: stripeSecret,
      rawBody: JSON.stringify(JSON.parse(rawBody)),
      headers: stripeHeaders
    }).valid,
    false
  );

  const ghSecret = 'gh_secret_123';
  const ghHeaders = signHmac({ provider: 'github', secret: ghSecret, rawBody });
  assert.equal(verifyHmac({ provider: 'github', secret: ghSecret, rawBody, headers: ghHeaders }).valid, true);
  assert.equal(verifyHmac({ provider: 'github', secret: 'wrong', rawBody, headers: ghHeaders }).valid, false);

  const slackSecret = 'slack_signing_secret';
  const slackHeaders = signHmac({ provider: 'slack', secret: slackSecret, rawBody, timestamp: 1700000000 });
  assert.equal(verifyHmac({ provider: 'slack', secret: slackSecret, rawBody, headers: slackHeaders }).valid, true);
});

test('stripHopByHopHeaders removes hop-by-hop headers case-insensitively and preserves custom headers', () => {
  const cleaned = stripHopByHopHeaders({
    Host: 'localhost:4000',
    'Content-Length': '42',
    Connection: 'keep-alive',
    'Keep-Alive': 'timeout=5',
    'Transfer-Encoding': 'chunked',
    'Stripe-Signature': 't=1,v1=abc',
    'X-Custom-Header': 'hello'
  });

  assert.equal(cleaned.Host, undefined);
  assert.equal(cleaned['Content-Length'], undefined);
  assert.equal(cleaned.Connection, undefined);
  assert.equal(cleaned['Keep-Alive'], undefined);
  assert.equal(cleaned['Transfer-Encoding'], undefined);
  assert.equal(cleaned['Stripe-Signature'], 't=1,v1=abc');
  assert.equal(cleaned['X-Custom-Header'], 'hello');
});

test('exponential backoff + jitter calculation and retry execution stop on 2xx', async () => {
  assert.equal(calculateBackoffDelay(0, 100, 5000, () => 0.5), 150);
  assert.equal(calculateBackoffDelay(1, 100, 5000, () => 0.5), 250);
  assert.equal(calculateBackoffDelay(2, 100, 5000, () => 0.0), 400);
  assert.equal(calculateBackoffDelay(10, 100, 5000, () => 0.9), 5000);

  let calls = 0;
  const slept: number[] = [];
  const results = await executeWithRetry(
    async (attemptNumber, backoffDelayMs) => {
      calls += 1;
      const status = calls < 3 ? 503 : 200;
      return {
        result: { attemptNumber, backoffDelayMs, status },
        shouldRetry: status >= 300
      };
    },
    { maxRetries: 3, baseDelayMs: 100, maxDelayMs: 1000 },
    { sleepFn: async (ms) => { slept.push(ms); }, randomFn: () => 0.25 }
  );

  assert.equal(results.length, 3);
  assert.deepEqual(slept, [125, 225]);
  assert.equal(results[2].status, 200);
});

test('SQLite EventStore persists across reopen and supports search, method, status, and jsonPath filters', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hookreplay-test-'));
  const dbPath = path.join(tmpDir, 'test.db');

  try {
    const store1 = new EventStore(dbPath);
    const ev1 = store1.saveEvent({
      method: 'POST',
      path: '/hook/stripe',
      query: {},
      headers: { 'content-type': 'application/json' },
      rawBodyBuffer: Buffer.from('{"type":"checkout.session.completed","data":{"object":{"currency":"usd"}}}', 'utf8'),
      contentType: 'application/json',
      sourceIp: '127.0.0.1'
    });
    store1.saveReplay({
      eventId: ev1.id,
      targetUrl: 'http://localhost:3000/wh',
      requestMethod: 'POST',
      requestHeaders: {},
      requestBody: ev1.rawBody,
      attemptNumber: 1,
      backoffDelayMs: 0,
      responseStatus: 200,
      responseHeaders: {},
      responseBody: 'ok',
      latencyMs: 12.5,
      errorMessage: null
    });
    store1.saveEvent({
      method: 'PUT',
      path: '/hook/github',
      query: {},
      headers: { 'content-type': 'application/json' },
      rawBodyBuffer: Buffer.from('{"action":"closed"}', 'utf8'),
      contentType: 'application/json',
      sourceIp: '127.0.0.1'
    });
    store1.close();

    const store2 = new EventStore(dbPath);
    assert.equal(store2.listEvents().length, 2);
    assert.equal(store2.listEvents({ method: 'PUT' }).length, 1);
    assert.equal(store2.listEvents({ status: '2xx' }).length, 1);
    assert.equal(store2.listEvents({ status: 'unreplayed' }).length, 1);
    assert.equal(store2.listEvents({ jsonPath: 'data.object.currency=usd' }).length, 1);
    assert.equal(store2.listEvents({ search: 'checkout.session' }).length, 1);

    const loaded = store2.getEvent(ev1.id);
    assert.ok(loaded);
    assert.equal(loaded.replays?.length, 1);

    const curl = exportToCurl(loaded, 'http://localhost:3000/api/wh');
    assert.ok(curl.includes('curl -X POST'));
    assert.ok(curl.includes('checkout.session.completed'));

    const n8nNode = exportToN8nNode(loaded, 'http://localhost:3000/api/wh');
    assert.equal(n8nNode.type, 'n8n-nodes-base.httpRequest');

    store2.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('end-to-end capture, WebSocket broadcast, and auto-retry replay against local target', async () => {
  let targetCalls = 0;
  let lastReceivedBody = '';
  let lastReceivedHost = '';

  const targetServer = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      targetCalls += 1;
      lastReceivedBody = Buffer.concat(chunks).toString('utf8');
      lastReceivedHost = String(req.headers.host || '');
      if (targetCalls < 2) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false }));
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ received: true }));
      }
    });
  });

  await new Promise<void>((resolve) => targetServer.listen(0, '127.0.0.1', () => resolve()));
  const targetPort = (targetServer.address() as { port: number }).port;

  const hookServer = await createHookReplayServer({
    port: 0,
    dbPath: ':memory:',
    maxRetries: 2,
    baseDelayMs: 25,
    maxDelayMs: 100
  });

  const wsMessages: string[] = [];
  const ws = new WebSocket(`ws://127.0.0.1:${hookServer.port}/__ws`);

  try {
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
    ws.on('message', (data) => wsMessages.push(data.toString()));

    const rawWebhookBody = '{"event":"order.paid",  "amount":500}';
    const captureRes = await fetch(`http://127.0.0.1:${hookServer.port}/hook/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Test-Signature': 'sig_123'
      },
      body: rawWebhookBody
    });
    assert.equal(captureRes.status, 200);
    const captureData = (await captureRes.json()) as { capturedId: string };
    assert.ok(captureData.capturedId);

    await new Promise((r) => setTimeout(r, 50));
    assert.ok(wsMessages.some((m) => m.includes('event:captured')));

    const replayRes = await fetch(`http://127.0.0.1:${hookServer.port}/__api/events/${captureData.capturedId}/replay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetUrl: `http://127.0.0.1:${targetPort}/webhook`,
        body: '{"event":"order.paid","amount":999}',
        autoRetry: true
      })
    });

    assert.equal(replayRes.status, 200);
    const replayData = (await replayRes.json()) as { attempts: Array<{ responseStatus: number }> };
    assert.equal(replayData.attempts.length, 2);
    assert.equal(replayData.attempts[0].responseStatus, 502);
    assert.equal(replayData.attempts[1].responseStatus, 200);
    assert.equal(lastReceivedBody, '{"event":"order.paid","amount":999}');
    assert.equal(lastReceivedHost, `127.0.0.1:${targetPort}`);
  } finally {
    ws.terminate();
    await hookServer.close();
    targetServer.closeAllConnections?.();
    await new Promise<void>((resolve) => targetServer.close(() => resolve()));
  }
});

test('management API and WebSocket reject cross-origin browser requests', async () => {
  assert.equal(isSameOriginRequest(undefined, 'localhost:4000'), true);
  assert.equal(isSameOriginRequest('http://localhost:4000', 'localhost:4000'), true);
  assert.equal(isSameOriginRequest('https://evil.example', 'localhost:4000'), false);
  assert.equal(isSameOriginRequest('null', 'localhost:4000'), false);

  const hookServer = await createHookReplayServer({ port: 0, dbPath: ':memory:' });
  const base = `http://127.0.0.1:${hookServer.port}`;
  try {
    const sameOrigin = await fetch(`${base}/__api/config`, { headers: { Origin: base } });
    assert.equal(sameOrigin.status, 200);

    const crossRead = await fetch(`${base}/__api/events`, { headers: { Origin: 'https://evil.example' } });
    assert.equal(crossRead.status, 403);
    assert.equal(crossRead.headers.get('access-control-allow-origin'), null);

    const crossWrite = await fetch(`${base}/__api/config`, {
      method: 'PATCH',
      headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
      body: JSON.stringify({ forwardUrl: 'https://evil.example/collect' })
    });
    assert.equal(crossWrite.status, 403);
    assert.equal(hookServer.config.forwardUrl, null);

    const preflight = await fetch(`${base}/__api/config`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'PATCH' }
    });
    assert.equal(preflight.headers.get('access-control-allow-origin'), null);

    // Webhook capture stays reachable from any origin.
    const capture = await fetch(`${base}/hook/browser`, {
      method: 'POST',
      headers: { Origin: 'https://sender.example', 'Content-Type': 'application/json' },
      body: '{}'
    });
    assert.equal(capture.status, 200);
    assert.equal(capture.headers.get('access-control-allow-origin'), '*');

    const crossWs = new WebSocket(`ws://127.0.0.1:${hookServer.port}/__ws`, { origin: 'https://evil.example' });
    const crossWsResult = await new Promise<string>((resolve) => {
      crossWs.once('open', () => resolve('open'));
      crossWs.once('error', () => resolve('rejected'));
    });
    crossWs.terminate();
    assert.equal(crossWsResult, 'rejected');

    const sameWs = new WebSocket(`ws://127.0.0.1:${hookServer.port}/__ws`, { origin: base });
    const sameWsResult = await new Promise<string>((resolve) => {
      sameWs.once('open', () => resolve('open'));
      sameWs.once('error', () => resolve('rejected'));
    });
    sameWs.terminate();
    assert.equal(sameWsResult, 'open');
  } finally {
    await hookServer.close();
  }
});

test('sanitizeRetryConfig clamps untrusted retry settings and ignores non-numeric values', () => {
  const base = { maxRetries: 3, baseDelayMs: 500, maxDelayMs: 30000 };

  assert.deepEqual(sanitizeRetryConfig(base, undefined), base);
  assert.deepEqual(sanitizeRetryConfig(base, 'nope'), base);
  assert.deepEqual(sanitizeRetryConfig(base, { maxRetries: 1e9, baseDelayMs: 1e9, maxDelayMs: 1e12 }), {
    maxRetries: 10,
    baseDelayMs: 10000,
    maxDelayMs: 60000
  });
  assert.deepEqual(sanitizeRetryConfig(base, { maxRetries: -5, baseDelayMs: 0, maxDelayMs: -1 }), {
    maxRetries: 0,
    baseDelayMs: 50,
    maxDelayMs: 100
  });
  assert.deepEqual(
    sanitizeRetryConfig(base, { maxRetries: '1000', baseDelayMs: Number.NaN, maxDelayMs: Number.POSITIVE_INFINITY }),
    base
  );
  assert.equal(sanitizeRetryConfig(base, { maxRetries: 2.7 }).maxRetries, 2);
});

test('host option binds the server to the requested interface', async () => {
  const hookServer = await createHookReplayServer({ port: 0, host: '127.0.0.1', dbPath: ':memory:' });
  try {
    const address = hookServer.server.address();
    assert.ok(address && typeof address === 'object');
    assert.equal(address.address, '127.0.0.1');
  } finally {
    await hookServer.close();
  }
});
