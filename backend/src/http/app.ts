import express, { type NextFunction, type Request, type Response } from 'express';

import { config } from '../config.js';
import { ApiError, errorEnvelope } from '../lib/errors.js';
import { apiRouter } from './routes.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');

  app.use((req: Request, res: Response, next: NextFunction) => {
    const origin = req.get('origin');
    if (origin && config.corsOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Accept');
      res.setHeader('Access-Control-Max-Age', '600');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: config.bodyLimit, strict: true }));

  app.use('/api/v1', apiRouter);

  app.use((_req, res) => {
    res.status(404).json(errorEnvelope('not_found', 'Route not found'));
  });

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof ApiError) {
      if (error.code === 'rate_limited' && error.details && typeof error.details === 'object') {
        const retryAfter = (error.details as { retry_after_seconds?: unknown })
          .retry_after_seconds;
        if (typeof retryAfter === 'number') {
          res.setHeader('Retry-After', String(retryAfter));
        }
      }
      res.status(error.status).json(errorEnvelope(error.code, error.message, error.details));
      return;
    }

    if (error instanceof SyntaxError && 'type' in error && error.type === 'entity.parse.failed') {
      res
        .status(422)
        .json(errorEnvelope('validation_error', 'Request body is not valid JSON', { fields: [] }));
      return;
    }
    if (error && typeof error === 'object' && 'type' in error && error.type === 'entity.too.large') {
      res
        .status(413)
        .json(errorEnvelope('validation_error', 'Request body is too large', { fields: [] }));
      return;
    }

    console.error('Unhandled HTTP error', error);
    res.status(500).json(errorEnvelope('internal_error', 'Internal server error'));
  });

  return app;
}
