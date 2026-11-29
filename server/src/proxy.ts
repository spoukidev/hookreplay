import { executeWithRetry } from './retry.js';
import type { EventStore } from './store.js';
import type { CapturedEvent, ReplayAttempt, RetryConfig } from './types.js';

const HOP_BY_HOP_HEADERS = new Set([
  'host',
  'content-length',
  'connection',
  'keep-alive',
  'transfer-encoding',
  'upgrade',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailers'
]);

export function stripHopByHopHeaders(headers: Record<string, string>): Record<string, string> {
  const cleaned: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (!HOP_BY_HOP_HEADERS.has(key.toLowerCase())) {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

export async function replayEvent(params: {
  event: CapturedEvent;
  targetUrl: string;
  store: EventStore;
  methodOverride?: string;
  headersOverride?: Record<string, string>;
  bodyOverride?: string;
  autoRetry: boolean;
  retryConfig: RetryConfig;
  onAttempt?: (attempt: ReplayAttempt) => void;
  sleepFn?: (ms: number) => Promise<void>;
}): Promise<ReplayAttempt[]> {
  const {
    event,
    targetUrl,
    store,
    methodOverride,
    headersOverride,
    bodyOverride,
    autoRetry,
    retryConfig,
    onAttempt,
    sleepFn
  } = params;

  const method = (methodOverride || event.method).toUpperCase();
  const forwardHeaders = stripHopByHopHeaders(headersOverride ?? event.headers);
  const rawBody = bodyOverride !== undefined ? bodyOverride : event.rawBody;

  const effectiveRetryConfig: RetryConfig = autoRetry
    ? retryConfig
    : { maxRetries: 0, baseDelayMs: retryConfig.baseDelayMs, maxDelayMs: retryConfig.maxDelayMs };

  const attempts = await executeWithRetry<ReplayAttempt>(
    async (attemptNumber, backoffDelayMs) => {
      const start = performance.now();
      let responseStatus: number | null = null;
      let responseHeaders: Record<string, string> = {};
      let responseBody = '';
      let errorMessage: string | null = null;

      try {
        const hasBody = !['GET', 'HEAD'].includes(method);
        const bodyPayload = hasBody
          ? event.isBinary && bodyOverride === undefined
            ? Buffer.from(rawBody, 'base64')
            : rawBody
          : undefined;

        const res = await fetch(targetUrl, {
          method,
          headers: forwardHeaders,
          body: bodyPayload,
          signal: AbortSignal.timeout(15000)
        });

        responseStatus = res.status;
        responseHeaders = Object.fromEntries(res.headers.entries());
        responseBody = await res.text();
      } catch (err) {
        errorMessage = err instanceof Error ? err.message : String(err);
      }

      const latencyMs = Math.round((performance.now() - start) * 100) / 100;
      const saved = store.saveReplay({
        eventId: event.id,
        targetUrl,
        requestMethod: method,
        requestHeaders: forwardHeaders,
        requestBody: rawBody,
        attemptNumber,
        backoffDelayMs,
        responseStatus,
        responseHeaders,
        responseBody,
        latencyMs,
        errorMessage
      });

      onAttempt?.(saved);

      const shouldRetry = errorMessage !== null || responseStatus === null || responseStatus < 200 || responseStatus >= 300;
      return { result: saved, shouldRetry };
    },
    effectiveRetryConfig,
    { sleepFn }
  );

  return attempts;
}
