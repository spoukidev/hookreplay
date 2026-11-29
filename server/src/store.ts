import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { CapturedEvent, ReplayAttempt } from './types.js';

export interface EventFilter {
  search?: string;
  method?: string;
  status?: string; // '2xx' | '4xx' | '5xx' | 'error' | 'unreplayed'
  jsonPath?: string; // e.g. 'data.object.currency=usd' or 'type=checkout.session.completed'
  limit?: number;
  offset?: number;
}

function getByDotPath(obj: unknown, dotPath: string): unknown {
  if (!obj || typeof obj !== 'object') return undefined;
  const parts = dotPath.split('.').filter(Boolean);
  let current: unknown = obj;
  for (const part of parts) {
    if (current === null || typeof current !== 'object') return undefined;
    if (Array.isArray(current)) {
      const idx = Number(part);
      if (Number.isNaN(idx)) return undefined;
      current = current[idx];
    } else {
      current = (current as Record<string, unknown>)[part];
    }
  }
  return current;
}

function matchesJsonPath(parsedJson: unknown, expr: string): boolean {
  const trimmed = expr.trim();
  if (!trimmed || parsedJson === null || parsedJson === undefined) return false;
  const eqIndex = trimmed.indexOf('=');
  if (eqIndex === -1) {
    return getByDotPath(parsedJson, trimmed) !== undefined;
  }
  const pathPart = trimmed.slice(0, eqIndex).trim();
  const expected = trimmed.slice(eqIndex + 1).trim();
  const actual = getByDotPath(parsedJson, pathPart);
  if (actual === undefined || actual === null) return false;
  return String(actual).toLowerCase() === expected.toLowerCase();
}

export class EventStore {
  private db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY,
        method TEXT NOT NULL,
        path TEXT NOT NULL,
        query_json TEXT NOT NULL,
        headers_json TEXT NOT NULL,
        raw_body TEXT NOT NULL,
        is_binary INTEGER NOT NULL DEFAULT 0,
        parsed_json TEXT,
        content_type TEXT,
        source_ip TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS replays (
        id TEXT PRIMARY KEY,
        event_id TEXT NOT NULL,
        target_url TEXT NOT NULL,
        request_method TEXT NOT NULL,
        request_headers_json TEXT NOT NULL,
        request_body TEXT NOT NULL,
        attempt_number INTEGER NOT NULL,
        backoff_delay_ms INTEGER NOT NULL DEFAULT 0,
        response_status INTEGER,
        response_headers_json TEXT NOT NULL,
        response_body TEXT NOT NULL,
        latency_ms REAL NOT NULL,
        error_message TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_events_created_at ON events(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_replays_event_id ON replays(event_id, created_at DESC);
    `);
  }

  saveEvent(input: {
    method: string;
    path: string;
    query: Record<string, string>;
    headers: Record<string, string>;
    rawBodyBuffer: Buffer;
    contentType: string | null;
    sourceIp: string | null;
  }): CapturedEvent {
    const id = `evt_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const createdAt = new Date().toISOString();

    const isBinary = this.detectBinary(input.rawBodyBuffer, input.contentType);
    const rawBody = isBinary
      ? input.rawBodyBuffer.toString('base64')
      : input.rawBodyBuffer.toString('utf8');

    let parsedJson: unknown | null = null;
    if (!isBinary && rawBody.trim().length > 0) {
      const trimmed = rawBody.trim();
      if (
        (input.contentType && input.contentType.toLowerCase().includes('json')) ||
        trimmed.startsWith('{') ||
        trimmed.startsWith('[')
      ) {
        try {
          parsedJson = JSON.parse(rawBody);
        } catch {
          parsedJson = null;
        }
      }
    }

    const stmt = this.db.prepare(`
      INSERT INTO events (
        id, method, path, query_json, headers_json, raw_body,
        is_binary, parsed_json, content_type, source_ip, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      id,
      input.method.toUpperCase(),
      input.path,
      JSON.stringify(input.query),
      JSON.stringify(input.headers),
      rawBody,
      isBinary ? 1 : 0,
      parsedJson !== null ? JSON.stringify(parsedJson) : null,
      input.contentType,
      input.sourceIp,
      createdAt
    );

    return {
      id,
      method: input.method.toUpperCase(),
      path: input.path,
      query: input.query,
      headers: input.headers,
      rawBody,
      isBinary,
      parsedJson,
      contentType: input.contentType,
      sourceIp: input.sourceIp,
      createdAt,
      lastStatus: null,
      lastLatencyMs: null,
      replayCount: 0,
      replays: []
    };
  }

  private detectBinary(buf: Buffer, contentType: string | null): boolean {
    if (contentType) {
      const lower = contentType.toLowerCase();
      if (
        lower.startsWith('image/') ||
        lower.startsWith('audio/') ||
        lower.startsWith('video/') ||
        lower.includes('octet-stream') ||
        lower.includes('pdf') ||
        lower.includes('zip')
      ) {
        return true;
      }
    }
    return buf.includes(0);
  }

  saveReplay(input: Omit<ReplayAttempt, 'id' | 'createdAt'>): ReplayAttempt {
    const id = `rep_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const createdAt = new Date().toISOString();

    const stmt = this.db.prepare(`
      INSERT INTO replays (
        id, event_id, target_url, request_method, request_headers_json,
        request_body, attempt_number, backoff_delay_ms, response_status,
        response_headers_json, response_body, latency_ms, error_message, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      id,
      input.eventId,
      input.targetUrl,
      input.requestMethod,
      JSON.stringify(input.requestHeaders),
      input.requestBody,
      input.attemptNumber,
      input.backoffDelayMs,
      input.responseStatus,
      JSON.stringify(input.responseHeaders),
      input.responseBody,
      input.latencyMs,
      input.errorMessage,
      createdAt
    );

    return { id, createdAt, ...input };
  }

  listEvents(filter: EventFilter = {}): CapturedEvent[] {
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (filter.method && filter.method !== 'ALL') {
      clauses.push('e.method = ?');
      params.push(filter.method.toUpperCase());
    }

    if (filter.search && filter.search.trim()) {
      const term = `%${filter.search.trim()}%`;
      clauses.push('(e.path LIKE ? OR e.raw_body LIKE ? OR e.headers_json LIKE ? OR e.id LIKE ?)');
      params.push(term, term, term, term);
    }

    const whereClause = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);
    const offset = Math.max(filter.offset ?? 0, 0);

    const rows = this.db
      .prepare(`
        SELECT
          e.*,
          (SELECT r.response_status FROM replays r WHERE r.event_id = e.id ORDER BY r.created_at DESC, r.rowid DESC LIMIT 1) AS last_status,
          (SELECT r.latency_ms FROM replays r WHERE r.event_id = e.id ORDER BY r.created_at DESC, r.rowid DESC LIMIT 1) AS last_latency_ms,
          (SELECT r.error_message FROM replays r WHERE r.event_id = e.id ORDER BY r.created_at DESC, r.rowid DESC LIMIT 1) AS last_error,
          (SELECT COUNT(*) FROM replays r WHERE r.event_id = e.id) AS replay_count
        FROM events e
        ${whereClause}
        ORDER BY e.created_at DESC, e.rowid DESC
        LIMIT ? OFFSET ?
      `)
      .all(...params, limit, offset);

    let events = rows.map((row) => this.mapEventRow(row));

    if (filter.status && filter.status !== 'ALL') {
      events = events.filter((ev) => {
        if (filter.status === 'unreplayed') return ev.replayCount === 0;
        if (filter.status === 'error') return ev.replayCount > 0 && ev.lastStatus === null;
        if (filter.status === '2xx') return ev.lastStatus !== null && ev.lastStatus >= 200 && ev.lastStatus < 300;
        if (filter.status === '4xx') return ev.lastStatus !== null && ev.lastStatus >= 400 && ev.lastStatus < 500;
        if (filter.status === '5xx') return ev.lastStatus !== null && ev.lastStatus >= 500;
        return true;
      });
    }

    if (filter.jsonPath && filter.jsonPath.trim()) {
      events = events.filter((ev) => matchesJsonPath(ev.parsedJson, filter.jsonPath!));
    }

    return events;
  }

  getEvent(id: string): CapturedEvent | null {
    const row = this.db
      .prepare(`
        SELECT
          e.*,
          (SELECT r.response_status FROM replays r WHERE r.event_id = e.id ORDER BY r.created_at DESC, r.rowid DESC LIMIT 1) AS last_status,
          (SELECT r.latency_ms FROM replays r WHERE r.event_id = e.id ORDER BY r.created_at DESC, r.rowid DESC LIMIT 1) AS last_latency_ms,
          (SELECT COUNT(*) FROM replays r WHERE r.event_id = e.id) AS replay_count
        FROM events e
        WHERE e.id = ?
      `)
      .get(id);

    if (!row) return null;

    const replayRows = this.db
      .prepare('SELECT * FROM replays WHERE event_id = ? ORDER BY created_at DESC, rowid DESC')
      .all(id);

    const event = this.mapEventRow(row);
    event.replays = replayRows.map((r) => this.mapReplayRow(r));
    return event;
  }

  deleteEvent(id: string): boolean {
    const result = this.db.prepare('DELETE FROM events WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  }

  clearAll(): void {
    this.db.exec('DELETE FROM replays; DELETE FROM events;');
  }

  close(): void {
    this.db.close();
  }

  private mapEventRow(row: Record<string, unknown>): CapturedEvent {
    return {
      id: String(row.id),
      method: String(row.method),
      path: String(row.path),
      query: JSON.parse(String(row.query_json || '{}')),
      headers: JSON.parse(String(row.headers_json || '{}')),
      rawBody: String(row.raw_body ?? ''),
      isBinary: Number(row.is_binary) === 1,
      parsedJson: row.parsed_json ? JSON.parse(String(row.parsed_json)) : null,
      contentType: row.content_type ? String(row.content_type) : null,
      sourceIp: row.source_ip ? String(row.source_ip) : null,
      createdAt: String(row.created_at),
      lastStatus: row.last_status !== null && row.last_status !== undefined ? Number(row.last_status) : null,
      lastLatencyMs:
        row.last_latency_ms !== null && row.last_latency_ms !== undefined ? Number(row.last_latency_ms) : null,
      replayCount: Number(row.replay_count ?? 0)
    };
  }

  private mapReplayRow(row: Record<string, unknown>): ReplayAttempt {
    return {
      id: String(row.id),
      eventId: String(row.event_id),
      targetUrl: String(row.target_url),
      requestMethod: String(row.request_method),
      requestHeaders: JSON.parse(String(row.request_headers_json || '{}')),
      requestBody: String(row.request_body ?? ''),
      attemptNumber: Number(row.attempt_number),
      backoffDelayMs: Number(row.backoff_delay_ms ?? 0),
      responseStatus:
        row.response_status !== null && row.response_status !== undefined ? Number(row.response_status) : null,
      responseHeaders: JSON.parse(String(row.response_headers_json || '{}')),
      responseBody: String(row.response_body ?? ''),
      latencyMs: Number(row.latency_ms ?? 0),
      errorMessage: row.error_message ? String(row.error_message) : null,
      createdAt: String(row.created_at)
    };
  }
}
