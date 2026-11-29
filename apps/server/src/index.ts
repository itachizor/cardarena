import { buildRuntime, type Runtime } from './runtime.js';
import { log } from './logger.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;
let runtime: Runtime | null = null;
let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info('server.shutdown', { signal });
  const forceExitTimer = setTimeout(() => {
    log.error('server.shutdown_timeout', { signal, timeoutMs: SHUTDOWN_TIMEOUT_MS });
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  forceExitTimer.unref();

  try {
    if (runtime) {
      await runtime.dispose();
    }
    clearTimeout(forceExitTimer);
    process.exit(0);
  } catch (error) {
    log.error('server.shutdown_error', {
      signal,
      message: (error as Error)?.message ?? String(error),
    });
    clearTimeout(forceExitTimer);
    process.exit(1);
  }
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

try {
  runtime = await buildRuntime();
  const port = await runtime.listen();
  log.info('server.ready', { port });
} catch (error: unknown) {
  const err = error as { message?: string; code?: string };
  log.error('server.failed_to_start', {
    message: err?.message ?? String(error),
    ...(err?.code ? { code: err.code } : {}),
  });
  if (runtime) {
    await runtime.dispose().catch(() => undefined);
  }
  process.exit(1);
}
