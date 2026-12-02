#!/usr/bin/env node
import { Command } from 'commander';
import { createHookReplayServer } from './server.js';

const program = new Command();

program
  .name('hookreplay')
  .description('Local-first webhook inspector, payload editor, HMAC verifier, and replayer')
  .version('1.0.0')
  .option('-p, --port <number>', 'Port to listen on', '4000')
  .option('-H, --host <address>', 'Interface to bind (e.g. 127.0.0.1); default is all interfaces')
  .option('-f, --forward <url>', 'Optional target URL to auto-forward incoming webhooks')
  .option('-d, --db <path>', 'SQLite database file path', './hookreplay.db')
  .option('--auto-retry', 'Enable exponential backoff + jitter retries on non-2xx responses', false)
  .option('--max-retries <number>', 'Maximum retry attempts when auto-retry is enabled', '3')
  .option('--base-delay <number>', 'Base backoff delay in ms', '500')
  .parse(process.argv);

const opts = program.opts();

async function start() {
  const instance = await createHookReplayServer({
    port: Number(opts.port),
    host: opts.host ? String(opts.host) : undefined,
    forwardUrl: opts.forward || null,
    dbPath: String(opts.db),
    autoRetry: Boolean(opts.autoRetry),
    maxRetries: Number(opts.maxRetries),
    baseDelayMs: Number(opts.baseDelay)
  });

  console.log('');
  console.log('  HookReplay v1.0.0 is running');
  console.log(`  Dashboard UI : http://localhost:${instance.port}`);
  console.log(`  Capture URL  : http://localhost:${instance.port}/hook`);
  console.log(`  Forwarding   : ${instance.config.forwardUrl || 'Manual replay only'}`);
  console.log(`  SQLite Store : ${instance.config.dbPath}`);
  console.log('');

  const shutdown = async () => {
    await instance.close();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start().catch((err) => {
  console.error('Failed to start HookReplay:', err);
  process.exit(1);
});
