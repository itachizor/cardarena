/**
 * Structured JSON logs. Never pass tokens, passwords, hands, or other secrets:
 * callers pass a context object with identifiers and codes only.
 */
type Level = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

function getMinLevel(): Level {
  const raw = process.env.LOG_LEVEL as Level | undefined;
  if (raw && raw in LEVEL_ORDER) return raw;
  return process.env.NODE_ENV === 'test' ? 'error' : 'info';
}

const REDACTED_KEYS =
  /^(token|authorization|password|passwordHash|tokenHash|hand|hands|cards|receipt|seed|shuffleSeed|shuffleSeedHex|deck|undealt|secret|secretState)$/i;

function redact(context: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(context)) {
    if (REDACTED_KEYS.test(key)) {
      out[key] = '[redacted]';
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      out[key] = redact(value as Record<string, unknown>);
    } else {
      out[key] = value;
    }
  }
  return out;
}

function emit(level: Level, event: string, context: Record<string, unknown> = {}): void {
  if (LEVEL_ORDER[level] < LEVEL_ORDER[getMinLevel()]) return;
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    event,
    ...redact(context),
  });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

export const log = {
  debug: (event: string, context?: Record<string, unknown>) => emit('debug', event, context),
  info: (event: string, context?: Record<string, unknown>) => emit('info', event, context),
  warn: (event: string, context?: Record<string, unknown>) => emit('warn', event, context),
  error: (event: string, context?: Record<string, unknown>) => emit('error', event, context),
};
