import { DurableObject } from 'cloudflare:workers';

interface WebhookMessage {
  id: string;
  sender: string;
  text: string;
  timestamp: number;
  platform: string;
  isSelf?: boolean;
  isSystem?: boolean;
}

export class WebhookDO extends DurableObject {
  private connections: Map<WebSocket, string> = new Map();

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/ws') {
      return this.handleWebSocket(request);
    }

    if (url.pathname === '/broadcast' && request.method === 'POST') {
      const message: WebhookMessage = await request.json();
      this.broadcast(message);
      return new Response('OK');
    }

    if (url.pathname === '/history') {
      const history = await this.ctx.storage.get<WebhookMessage[]>('message_history') || [];
      return Response.json(history);
    }

    return new Response('Not found', { status: 404 });
  }

  private handleWebSocket(request: Request): Response {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    this.ctx.acceptWebSocket(server, ['webhook']);

    this.connections.set(server, 'connected');

    // Send recent history
    this.ctx.blockConcurrencyWhile(async () => {
      const history = await this.ctx.storage.get<WebhookMessage[]>('message_history') || [];
      const recent = history.slice(-50);
      server.send(JSON.stringify({ type: 'history', messages: recent }));
    });

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    // Handle incoming messages from clients (e.g., send replies)
    try {
      const data = JSON.parse(typeof message === 'string' ? message : new TextDecoder().decode(message));

      if (data.type === 'reply') {
        // Forward reply to external API
        console.log('Reply to send:', data);
      }
    } catch (err) {
      console.error('WebSocket message error:', err);
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string, wasClean: boolean) {
    this.connections.delete(ws);
  }

  async webSocketError(ws: WebSocket, error: unknown) {
    this.connections.delete(ws);
  }

  private broadcast(message: WebhookMessage) {
    // Store in history
    this.ctx.blockConcurrencyWhile(async () => {
      const history = await this.ctx.storage.get<WebhookMessage[]>('message_history') || [];
      history.push(message);
      // Keep last 1000 messages
      if (history.length > 1000) history.splice(0, history.length - 1000);
      await this.ctx.storage.put('message_history', history);
    });

    // Broadcast to all connected WebSocket clients
    const payload = JSON.stringify({ type: 'message', message });
    for (const [ws] of this.connections) {
      try {
        ws.send(payload);
      } catch (err) {
        this.connections.delete(ws);
      }
    }
  }
}
