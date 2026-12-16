import type { NextFunction, Request, Response } from 'express';
import { httpDuration, secondsSince } from './metrics.js';

/**
 * Mesure la durée de chaque requête HTTP. La route est le motif Express
 * (`/api/v1/devices/:id`), jamais l'URL brute, pour garder peu de séries.
 */
export function httpMetrics(req: Request, res: Response, next: NextFunction) {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const route = (req.route as { path?: string } | undefined)?.path;
    httpDuration.observe(
      {
        method: req.method,
        route: route ? `${req.baseUrl}${route}` : 'autre',
        status: String(res.statusCode),
      },
      secondsSince(start),
    );
  });
  next();
}
