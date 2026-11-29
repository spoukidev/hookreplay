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
