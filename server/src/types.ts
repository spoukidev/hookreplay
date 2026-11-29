export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS' | 'HEAD';

export type HmacProvider = 'stripe' | 'github' | 'slack' | 'custom';

export interface ReplayAttempt {
  id: string;
  eventId: string;
  targetUrl: string;
  requestMethod: string;
  requestHeaders: Record<string, string>;
  requestBody: string;
  attemptNumber: number;
  backoffDelayMs: number;
  responseStatus: number | null;
  responseHeaders: Record<string, string>;
  responseBody: string;
  latencyMs: number;
  errorMessage: string | null;
  createdAt: string;
}

export interface CapturedEvent {
  id: string;
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  rawBody: string;
  isBinary: boolean;
  parsedJson: unknown | null;
  contentType: string | null;
  sourceIp: string | null;
  createdAt: string;
  lastStatus: number | null;
  lastLatencyMs: number | null;
  replayCount: number;
  replays?: ReplayAttempt[];
}

export interface HmacVerifyResult {
  valid: boolean;
  provider: HmacProvider;
  headerName: string;
  expectedSignature?: string;
  receivedSignature?: string;
  reason: string;
}

export interface RetryConfig {
  maxRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

export interface ServerConfig {
  port: number;
  forwardUrl: string | null;
  autoRetry: boolean;
  retryConfig: RetryConfig;
  dbPath: string;
}

export type WsMessage =
  | { type: 'event:captured'; payload: CapturedEvent }
  | { type: 'replay:attempt'; payload: ReplayAttempt }
  | { type: 'replay:complete'; payload: { eventId: string; attempt: ReplayAttempt } }
  | { type: 'events:cleared' }
  | { type: 'config:updated'; payload: ServerConfig };
