import { createHmac, timingSafeEqual } from 'node:crypto';
import type { HmacProvider, HmacVerifyResult } from './types.js';

function getHeaderCaseInsensitive(headers: Record<string, string>, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return v;
  }
  return undefined;
}

function safeHexCompare(expectedHex: string, receivedHex: string): boolean {
  const cleanExpected = expectedHex.trim().toLowerCase();
  const cleanReceived = receivedHex.trim().toLowerCase();
  if (!cleanExpected || cleanExpected.length !== cleanReceived.length) return false;
  try {
    return timingSafeEqual(Buffer.from(cleanExpected, 'utf8'), Buffer.from(cleanReceived, 'utf8'));
  } catch {
    return false;
  }
}

export function verifyHmac(params: {
  provider: HmacProvider;
  secret: string;
  rawBody: string | Buffer;
  headers: Record<string, string>;
  customHeader?: string;
}): HmacVerifyResult {
  const { provider, secret, rawBody, headers, customHeader } = params;
  const bodyBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, 'utf8');

  if (!secret) {
    return {
      valid: false,
      provider,
      headerName: '',
      reason: 'Signing secret is required for verification'
    };
  }

  if (provider === 'stripe') {
    const headerName = 'stripe-signature';
    const sigHeader = getHeaderCaseInsensitive(headers, headerName);
    if (!sigHeader) {
      return { valid: false, provider, headerName, reason: 'Missing Stripe-Signature header' };
    }
    const pairs = sigHeader.split(',').map((part) => part.trim().split('='));
    const timestamp = pairs.find(([k]) => k === 't')?.[1];
    const v1Signatures = pairs.filter(([k]) => k === 'v1').map(([, v]) => v).filter(Boolean);
    if (!timestamp || v1Signatures.length === 0) {
      return { valid: false, provider, headerName, reason: 'Malformed Stripe-Signature header (missing t or v1)' };
    }
    const signedPayload = Buffer.concat([Buffer.from(`${timestamp}.`, 'utf8'), bodyBuf]);
    const expected = createHmac('sha256', secret).update(signedPayload).digest('hex');
    const matched = v1Signatures.some((sig) => safeHexCompare(expected, sig));
    return {
      valid: matched,
      provider,
      headerName,
      expectedSignature: `t=${timestamp},v1=${expected}`,
      receivedSignature: sigHeader,
      reason: matched ? 'Stripe v1 signature verified against exact raw body' : 'Stripe v1 signature mismatch'
    };
  }

  if (provider === 'github') {
    const headerName = 'x-hub-signature-256';
    const sigHeader = getHeaderCaseInsensitive(headers, headerName);
    if (!sigHeader) {
      return { valid: false, provider, headerName, reason: 'Missing X-Hub-Signature-256 header' };
    }
    const expectedHex = createHmac('sha256', secret).update(bodyBuf).digest('hex');
    const expectedFull = `sha256=${expectedHex}`;
    const receivedHex = sigHeader.startsWith('sha256=') ? sigHeader.slice(7) : sigHeader;
    const matched = sigHeader.startsWith('sha256=') && safeHexCompare(expectedHex, receivedHex);
    return {
      valid: matched,
      provider,
      headerName,
      expectedSignature: expectedFull,
      receivedSignature: sigHeader,
      reason: matched ? 'GitHub SHA-256 signature verified' : 'GitHub signature mismatch'
    };
  }

  if (provider === 'slack') {
    const headerName = 'x-slack-signature';
    const sigHeader = getHeaderCaseInsensitive(headers, headerName);
    const timestamp = getHeaderCaseInsensitive(headers, 'x-slack-request-timestamp');
    if (!sigHeader || !timestamp) {
      return {
        valid: false,
        provider,
        headerName,
        reason: 'Missing X-Slack-Signature or X-Slack-Request-Timestamp header'
      };
    }
    const base = Buffer.concat([Buffer.from(`v0:${timestamp}:`, 'utf8'), bodyBuf]);
    const expectedHex = createHmac('sha256', secret).update(base).digest('hex');
    const expectedFull = `v0=${expectedHex}`;
    const receivedHex = sigHeader.startsWith('v0=') ? sigHeader.slice(3) : sigHeader;
    const matched = sigHeader.startsWith('v0=') && safeHexCompare(expectedHex, receivedHex);
    return {
      valid: matched,
      provider,
      headerName,
      expectedSignature: expectedFull,
      receivedSignature: sigHeader,
      reason: matched ? 'Slack v0 signature verified' : 'Slack signature mismatch'
    };
  }

  const headerName = (customHeader || 'x-webhook-signature').toLowerCase();
  const sigHeader = getHeaderCaseInsensitive(headers, headerName);
  if (!sigHeader) {
    return { valid: false, provider: 'custom', headerName, reason: `Missing ${headerName} header` };
  }
  const expectedHex = createHmac('sha256', secret).update(bodyBuf).digest('hex');
  const receivedClean = sigHeader.replace(/^sha256=/i, '');
  const matched = safeHexCompare(expectedHex, receivedClean);
  return {
    valid: matched,
    provider: 'custom',
    headerName,
    expectedSignature: expectedHex,
    receivedSignature: sigHeader,
    reason: matched ? 'Custom HMAC-SHA256 signature verified' : 'Custom HMAC-SHA256 signature mismatch'
  };
}

export function signHmac(params: {
  provider: HmacProvider;
  secret: string;
  rawBody: string | Buffer;
  timestamp?: number;
  customHeader?: string;
}): Record<string, string> {
  const { provider, secret, rawBody, customHeader } = params;
  const ts = params.timestamp ?? Math.floor(Date.now() / 1000);
  const bodyBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, 'utf8');

  if (provider === 'stripe') {
    const signedPayload = Buffer.concat([Buffer.from(`${ts}.`, 'utf8'), bodyBuf]);
    const sig = createHmac('sha256', secret).update(signedPayload).digest('hex');
    return { 'stripe-signature': `t=${ts},v1=${sig}` };
  }

  if (provider === 'github') {
    const sig = createHmac('sha256', secret).update(bodyBuf).digest('hex');
    return { 'x-hub-signature-256': `sha256=${sig}` };
  }

  if (provider === 'slack') {
    const base = Buffer.concat([Buffer.from(`v0:${ts}:`, 'utf8'), bodyBuf]);
    const sig = createHmac('sha256', secret).update(base).digest('hex');
    return {
      'x-slack-request-timestamp': String(ts),
      'x-slack-signature': `v0=${sig}`
    };
  }

  const headerName = (customHeader || 'x-webhook-signature').toLowerCase();
  const sig = createHmac('sha256', secret).update(bodyBuf).digest('hex');
  return { [headerName]: sig };
}
