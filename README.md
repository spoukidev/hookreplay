# HookReplay — Local Webhook Inspector & Replayer

> **Built to stop debugging Stripe, GitHub, and n8n webhooks in production.** Capture incoming HTTP webhooks locally, inspect exact raw bytes, verify or re-sign HMAC signatures, mutate payloads inline, and replay against `localhost` with exponential backoff and jitter.

## Core Capabilities

- **Zero-Config Capture Listener:** Accepts `POST`, `PUT`, `GET`, `PATCH`, `DELETE` on `/hook` and `/hook/*` while preserving the exact raw byte stream for HMAC integrity.
- **Real-Time WebSocket Dashboard:** Dark-mode split-pane React UI pushed instantaneously over `/__ws` (zero polling).
- **Inline Payload & Header Editor:** Edit JSON bodies or headers and replay immediately; strips hop-by-hop headers (`Host`, `Content-Length`, `Connection`) automatically.
- **Retry with Exponential Backoff + Jitter:** Optional automatic retry engine ($\text{delay} = \text{baseDelay} \times 2^{\text{attempt}} + \text{jitter}$) on network errors or non-2xx responses.
- **HMAC Signature Verification & Re-Signing:** Supports Stripe (`Stripe-Signature`), GitHub (`X-Hub-Signature-256`), Slack (`X-Slack-Signature`), and custom HMAC-SHA256 headers using `crypto.timingSafeEqual`.
- **SQLite Persistence & Search:** Uses Node's built-in `node:sqlite` (`DatabaseSync` in WAL mode) with filtering by text, HTTP method, status class, and dot-notation JSON path (e.g., `data.object.currency=usd`).
- **One-Click Export:** Export any captured webhook as an escaped `cURL` command or a ready-to-paste `n8n-nodes-base.httpRequest` node JSON.

## Architecture

```mermaid
flowchart LR
    P[Stripe / GitHub / n8n] -->|POST /hook/*| S[Express Raw Listener]
    S -->|Exact Raw Bytes| DB[(SQLite WAL Store)]
    S -->|Broadcast Event| WS[WebSocket /__ws]
    WS --> UI[React Dark-Mode UI]
    UI -->|Edit / Re-sign / Replay| R[Proxy + Exponential Backoff Engine]
    R -->|Stripped Hop-by-Hop Headers| L[localhost:3000/api/webhook]
    R -->|Save Attempt & Latency| DB
```

## One-Command Quickstart

Requires **Node.js 22.5+** (built-in `node:sqlite`) or **Docker**:

```bash
# Install dependencies and build server + React UI
npm run install:all
npm run build

# Start HookReplay on port 4000 (optional auto-forwarding)
node ./server/dist/cli.js --port 4000 --forward http://localhost:3000/api/webhook
```

By default the server listens on **all network interfaces**, so anyone who can reach the port can read captured payloads (including signature headers and secrets in bodies) and use the replay endpoint to send requests from your machine. On a shared or untrusted network, bind to loopback and expose it through a tunnel if you need external webhooks:

```bash
node ./server/dist/cli.js --host 127.0.0.1 --port 4000
```

Or run with Docker Compose:

```bash
docker compose up --build
```

## Testing

```bash
npm test
```
