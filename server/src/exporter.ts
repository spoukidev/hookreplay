import { stripHopByHopHeaders } from './proxy.js';
import type { CapturedEvent } from './types.js';

function shellEscapeSingleQuotes(str: string): string {
  return str.replace(/'/g, `'\\''`);
}

export function exportToCurl(event: CapturedEvent, targetUrl = 'http://localhost:3000/webhook'): string {
  const headers = stripHopByHopHeaders(event.headers);
  const parts: string[] = [`curl -X ${event.method} '${shellEscapeSingleQuotes(targetUrl)}'`];

  for (const [k, v] of Object.entries(headers)) {
    parts.push(`  -H '${shellEscapeSingleQuotes(`${k}: ${v}`)}'`);
  }

  if (event.rawBody && !['GET', 'HEAD'].includes(event.method.toUpperCase())) {
    parts.push(`  -d '${shellEscapeSingleQuotes(event.rawBody)}'`);
  }

  return parts.join(' \\\n');
}

export function exportToN8nNode(event: CapturedEvent, targetUrl = 'http://localhost:3000/webhook'): Record<string, unknown> {
  const headers = stripHopByHopHeaders(event.headers);
  const headerParameters = Object.entries(headers).map(([name, value]) => ({ name, value }));

  const hasBody = Boolean(event.rawBody) && !['GET', 'HEAD'].includes(event.method.toUpperCase());
  const parameters: Record<string, unknown> = {
    method: event.method.toUpperCase(),
    url: targetUrl,
    sendHeaders: headerParameters.length > 0,
    headerParameters: {
      parameters: headerParameters
    }
  };

  if (hasBody) {
    parameters.sendBody = true;
    if (event.parsedJson !== null) {
      parameters.specifyBody = 'json';
      parameters.jsonBody = JSON.stringify(event.parsedJson, null, 2);
    } else {
      parameters.contentType = 'raw';
      parameters.rawContentType = event.contentType || 'text/plain';
      parameters.body = event.rawBody;
    }
  }

  return {
    name: `Replay ${event.method} ${event.path}`,
    type: 'n8n-nodes-base.httpRequest',
    typeVersion: 4.2,
    position: [460, 300],
    parameters
  };
}
