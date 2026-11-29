import type { NextFunction, Request, Response } from 'express';
import { log } from './logger.js';

export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'AppError';
  }

  static badRequest(code: string, message: string, details?: unknown): AppError {
    return new AppError(400, code, message, details);
  }

  static unauthorized(message = 'Authentication required'): AppError {
    return new AppError(401, 'NOT_AUTHENTICATED', message);
  }

  static forbidden(message = 'Not allowed'): AppError {
    return new AppError(403, 'FORBIDDEN', message);
  }

  static notFound(message = 'Not found'): AppError {
    return new AppError(404, 'NOT_FOUND', message);
  }

  static conflict(code: string, message: string): AppError {
    return new AppError(409, code, message);
  }

  static tooMany(message = 'Too many requests', retryAfterSeconds = 60): AppError {
    return new AppError(429, 'RATE_LIMITED', message, { retryAfterSeconds }, retryAfterSeconds);
  }
}

export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: `No route for ${req.method} ${req.path}` } });
}

export function errorHandler(error: unknown, req: Request, res: Response, _next: NextFunction): void {
  if (error instanceof SyntaxError) {
    res.status(400).json({ error: { code: 'VALIDATION', message: 'Malformed JSON body' } });
    return;
  }
  if (error instanceof AppError) {
    if (error.status >= 500) {
      log.error('http.error', { path: req.path, code: error.code, message: error.message });
    }
    if (error.status === 429) {
      res.setHeader('Retry-After', String(Math.max(1, error.retryAfterSeconds ?? 60)));
    }
    res.status(error.status).json({
      error: { code: error.code, message: error.message, details: error.details },
    });
    return;
  }
  const message = error instanceof Error ? error.message : 'Unexpected error';
  log.error('http.unhandled', { path: req.path, message });
  res.status(500).json({ error: { code: 'INTERNAL', message: 'Internal server error' } });
}

/** Wraps async handlers so rejected promises reach the error handler. */
export function asyncHandler<T extends Request>(
  handler: (req: T, res: Response, next: NextFunction) => Promise<unknown>,
) {
  return (req: T, res: Response, next: NextFunction): void => {
    void handler(req, res, next).catch(next);
  };
}
