import { Response } from 'express';
import { Pool, PoolClient } from 'pg';
import { PgNotifyPayload, SSEEvent } from '../types';

interface SSEClient {
  id: string;
  res: Response;
}

export class SSEManager {
  private clients    = new Map<string, SSEClient>();
  private listenClient: PoolClient | null = null;
  private pool: Pool;

  constructor(pool: Pool) {
    this.pool = pool;
  }

  async start() {
    await this.setupListen();
    // Keepalive every 25s — sent WITHOUT an id field so it never
    // overwrites the browser's Last-Event-ID
    setInterval(() => {
      this.clients.forEach(({ res }) => {
        try {
          res.write(': keepalive\n\n'); // SSE comment line — no id, no event name
        } catch { /* client disconnected */ }
      });
    }, 25_000);
    console.log('[SSE] Manager started');
  }

  private async setupListen() {
    try {
      this.listenClient = await this.pool.connect();

      this.listenClient.on('notification', (msg) => {
        if (msg.channel !== 'order_changes' || !msg.payload) return;
        try {
          const data: PgNotifyPayload = JSON.parse(msg.payload);
          // id = the BIGSERIAL from order_events — monotonically increasing
          const event: SSEEvent = {
            id:   String(data.eventId),
            type: 'order_updated',
            payload: {
              orderId:   data.payload.orderId,
              status:    data.payload.status,
              claimedBy: data.payload.claimedBy,
              version:   data.payload.version,
              productId: data.payload.productId,
              updatedAt: data.payload.updatedAt,
            },
          };
          this.broadcast(event);
        } catch (e) {
          console.error('[SSE] Failed to parse NOTIFY payload:', e);
        }
      });

      this.listenClient.on('error', async (err) => {
        console.error('[SSE] LISTEN client error, reconnecting...', err.message);
        this.listenClient?.release();
        this.listenClient = null;
        setTimeout(() => this.setupListen(), 3000);
      });

      await this.listenClient.query('LISTEN order_changes');
      console.log('[SSE] LISTEN active on order_changes');
    } catch (err) {
      console.error('[SSE] Could not setup LISTEN:', err);
      setTimeout(() => this.setupListen(), 3000);
    }
  }

  addClient(res: Response, clientId: string, lastEventId: string | null) {
    res.writeHead(200, {
      'Content-Type':      'text/event-stream',
      'Cache-Control':     'no-cache',
      'Connection':        'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    this.clients.set(clientId, { id: clientId, res });
    console.log(`[SSE] Client connected: ${clientId}, total: ${this.clients.size}`);

    // Send connected ack WITHOUT an id — must not clobber Last-Event-ID
    try {
      res.write('event: connected\n');
      res.write('data: {}\n\n');
    } catch { /* already closed */ }

    res.on('close', () => {
      this.clients.delete(clientId);
      console.log(`[SSE] Client disconnected: ${clientId}, total: ${this.clients.size}`);
    });
  }

  private sendToClient(res: Response, event: SSEEvent) {
    try {
      res.write(`id: ${event.id}\n`);
      res.write(`event: ${event.type}\n`);
      res.write(`data: ${JSON.stringify(event.payload)}\n\n`);
    } catch { /* client disconnected */ }
  }

  broadcast(event: SSEEvent) {
    this.clients.forEach(({ res }) => this.sendToClient(res, event));
  }

  get clientCount() {
    return this.clients.size;
  }
}
