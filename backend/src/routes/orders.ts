import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { SSEManager } from '../services/SSEManager';
import {
  listOrders,
  claimOrder,
  fulfillOrder,
  getMissedEvents,
} from '../services/ordersService';
import { Order } from '../types';

type FailResult  = { success: false; reason: string };
type OkResult<T> = { success: true;  data: T };

export function createOrdersRouter(sseManager: SSEManager): Router {
  const router = Router();

  // ─── GET /orders ─────────────────────────────────────────────────────────────
  router.get('/', async (req: Request, res: Response) => {
    try {
      const schema = z.object({
        status: z.enum(['pending', 'claimed', 'fulfilled', 'cancelled']).optional(),
        search: z.string().max(100).optional(),
        limit:  z.coerce.number().int().min(1).max(200).default(50),
        cursor: z.string().optional(),
      });
      const parsed = schema.parse(req.query);
      const page = await listOrders({
        status: parsed.status,
        search: parsed.search,
        limit:  parsed.limit,
        cursor: parsed.cursor,
      });
      res.json(page);
    } catch (err) {
      if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors });
      console.error('[GET /orders]', err);
      res.status(500).json({ error: 'internal_error' });
    }
  });

  // ─── POST /orders/:id/claim ───────────────────────────────────────────────────
  router.post('/:id/claim', async (req: Request, res: Response) => {
    try {
      const schema = z.object({
        claimedBy: z.string().min(1).max(100),
        version:   z.number().int().min(0),
      });
      const { claimedBy, version } = schema.parse(req.body);
      const raw = await claimOrder(req.params.id, claimedBy, version);

      if (!raw.success) {
        const result = raw as FailResult;
        const statusCode =
          result.reason === 'out_of_stock'              ? 409 :
          result.reason === 'already_taken'             ? 409 :
          result.reason === 'order_locked_or_not_found' ? 409 :
          result.reason === 'version_conflict'          ? 409 : 400;
        return res.status(statusCode).json({ error: result.reason });
      }

      res.json({ order: (raw as OkResult<Order>).data });
    } catch (err) {
      if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors });
      console.error('[POST /orders/:id/claim]', err);
      res.status(500).json({ error: 'internal_error' });
    }
  });

  // ─── POST /orders/:id/fulfill ─────────────────────────────────────────────────
  router.post('/:id/fulfill', async (req: Request, res: Response) => {
    try {
      const schema = z.object({ claimedBy: z.string().min(1).max(100) });
      const { claimedBy } = schema.parse(req.body);
      const raw = await fulfillOrder(req.params.id, claimedBy);

      if (!raw.success) {
        return res.status(409).json({ error: (raw as FailResult).reason });
      }

      res.json({ order: (raw as OkResult<Order>).data });
    } catch (err) {
      if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors });
      console.error('[POST /orders/:id/fulfill]', err);
      res.status(500).json({ error: 'internal_error' });
    }
  });

  // ─── POST /orders/:id/cancel ──────────────────────────────────────────────────
  // Cancels a pending order and restores stock if it was claimed
  router.post('/:id/cancel', async (req: Request, res: Response) => {
    try {
      const schema = z.object({ claimedBy: z.string().min(1).max(100).optional() });
      const { claimedBy } = schema.parse(req.body);
      const raw = await cancelOrder(req.params.id, claimedBy);

      if (!raw.success) {
        return res.status(409).json({ error: (raw as FailResult).reason });
      }

      res.json({ order: (raw as OkResult<Order>).data });
    } catch (err) {
      if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors });
      console.error('[POST /orders/:id/cancel]', err);
      res.status(500).json({ error: 'internal_error' });
    }
  });

  // ─── GET /orders/events (SSE) ─────────────────────────────────────────────────
  router.get('/events', async (req: Request, res: Response) => {
    const clientId  = `${Date.now()}-${Math.random().toString(36).slice(2)}`;

    // Accept lastEventId from both header (native EventSource reconnect)
    // and query param (manual reconnect from useOrderSSE)
    const rawHeader  = req.headers['last-event-id'];
    const headerVal  = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader ?? null;
    const queryVal   = req.query['lastEventId'] as string | undefined ?? null;
    const lastIdStr  = headerVal ?? queryVal;

    // Register client FIRST so live events start flowing immediately
    sseManager.addClient(res, clientId, lastIdStr);

    // THEN replay missed events — this ordering prevents the race between
    // replay and live stream: any live event that fires after addClient
    // is buffered by the TCP stack even while we're still writing replay
    if (lastIdStr !== null) {
      const lastEventId = parseInt(lastIdStr, 10);
      if (!isNaN(lastEventId) && lastEventId > 0) {
        try {
          // Paginate replay in chunks of 200 to avoid blocking the event loop
          let from = lastEventId;
          let chunk: any[];
          do {
            chunk = await getMissedEvents(from, 200);
            for (const ev of chunk) {
              res.write(`id: ${ev.id}\n`);
              res.write(`event: order_updated\n`);
              res.write(`data: ${JSON.stringify(ev.payload)}\n\n`);
              from = ev.id;
            }
          } while (chunk.length === 200);
        } catch (err) {
          console.error('[SSE] Failed to replay missed events:', err);
        }
      }
    }

    req.on('close', () => {});
  });

  return router;
}

// Import cancelOrder here to avoid circular dep issues
import { cancelOrder } from '../services/ordersService';
