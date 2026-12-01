import type { RetryConfig } from './types.js';

export function calculateBackoffDelay(
  attempt: number,
  baseDelayMs: number,
  maxDelayMs = 30000,
  randomFn: () => number = Math.random
): number {
  const exponential = baseDelayMs * Math.pow(2, attempt);
  const jitter = Math.floor(randomFn() * baseDelayMs);
  return Math.min(maxDelayMs, Math.round(exponential + jitter));
}

export const RETRY_LIMITS = {
  maxRetries: { min: 0, max: 10 },
  baseDelayMs: { min: 50, max: 10000 },
  maxDelayMs: { min: 100, max: 60000 }
} as const;

function clampFinite(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

/**
 * Merge untrusted retry settings (e.g. from an API request body) into a base config,
 * ignoring non-finite values and clamping each field to RETRY_LIMITS.
 */
export function sanitizeRetryConfig(base: RetryConfig, input: unknown): RetryConfig {
  const src = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  return {
    maxRetries: Math.floor(
      clampFinite(src.maxRetries, base.maxRetries, RETRY_LIMITS.maxRetries.min, RETRY_LIMITS.maxRetries.max)
    ),
    baseDelayMs: clampFinite(
      src.baseDelayMs,
      base.baseDelayMs,
      RETRY_LIMITS.baseDelayMs.min,
      RETRY_LIMITS.baseDelayMs.max
    ),
    maxDelayMs: clampFinite(src.maxDelayMs, base.maxDelayMs, RETRY_LIMITS.maxDelayMs.min, RETRY_LIMITS.maxDelayMs.max)
  };
}

export interface RetryAttemptOutcome<T> {
  result: T;
  shouldRetry: boolean;
}

export async function executeWithRetry<T>(
  operation: (attemptNumber: number, backoffDelayMs: number) => Promise<RetryAttemptOutcome<T>>,
  config: RetryConfig,
  options?: {
    sleepFn?: (ms: number) => Promise<void>;
    randomFn?: () => number;
  }
): Promise<T[]> {
  const sleep = options?.sleepFn ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const randomFn = options?.randomFn ?? Math.random;
  const outcomes: T[] = [];
  let nextDelayMs = 0;

  for (let attempt = 0; attempt <= config.maxRetries; attempt++) {
    if (attempt > 0) {
      await sleep(nextDelayMs);
    }

    const { result, shouldRetry } = await operation(attempt + 1, nextDelayMs);
    outcomes.push(result);

    if (!shouldRetry || attempt === config.maxRetries) {
      break;
    }

    nextDelayMs = calculateBackoffDelay(attempt, config.baseDelayMs, config.maxDelayMs, randomFn);
  }

  return outcomes;
}
