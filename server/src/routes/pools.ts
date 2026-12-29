import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { isDayKey } from '../lib/time';
import * as pools from '../services/pools-public';

const venueParam = z.object({ id: z.string().regex(/^v_[A-Za-z0-9_]{1,40}$/, 'Unknown turf.') });

/** Swimming pools for players (no sign-in): list with filters, one pool, its times. Never cached. */
export function registerPoolRoutes(app: FastifyInstance, parse: <T extends z.ZodType>(schema: T, data: unknown) => z.infer<T>) {
  const read = { config: { rateLimit: { max: 90, timeWindow: '1 minute' } } };
  app.get('/v1/pools', read, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return pools.listPools(parse(pools.poolListQuery, req.query));
  });
  app.get('/v1/venues/:id/pool', read, async (req) => pools.publicPool(parse(venueParam, req.params).id));
  app.get('/v1/venues/:id/pool/slots', read, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return pools.publicPoolSlots(parse(venueParam, req.params).id, parse(z.object({ day: z.string().refine(isDayKey, 'Invalid date.') }), req.query).day);
  });
}
