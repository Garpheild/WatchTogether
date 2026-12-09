import { createServer, type IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';

import { WebSocketServer } from 'ws';

import { config } from './config.js';
import { closePool } from './db.js';
import { iso } from './lib/time.js';
import { getActiveParticipant, type Actor } from './services/roomService.js';
import { consumeWsTicket } from './services/ticketService.js';
import { createApp } from './http/app.js';
import { hub } from './realtime/hub.js';
import { WS_CLOSE } from './realtime/protocol.js';

const app = createApp();
const server = createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: config.wsMaxPayloadBytes });

const WS_ROOM_PATH = /^\/api\/v1\/ws\/rooms\/([a-z0-9]{8,12})$/;

function rejectUpgrade(socket: Duplex, status: number, message: string): void {
  try {
    socket.write(
      `HTTP/1.1 ${status} ${message}\r\nConnection: close\r\nContent-Type: text/plain\r\nContent-Length: ${message.length}\r\n\r\n${message}`,
    );
  } finally {
    socket.destroy();
  }
}

server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
  void (async () => {
    const origin = request.headers.origin;
    if (origin && !config.corsOrigins.includes(origin)) {
      rejectUpgrade(socket, 403, 'Forbidden');
      return;
    }

    const url = new URL(request.url ?? '/', 'http://localhost');
    const match = WS_ROOM_PATH.exec(url.pathname);
    if (!match?.[1]) {
      rejectUpgrade(socket, 404, 'Not Found');
      return;
    }
    const roomCode = match[1];
    const ticket = url.searchParams.get('ticket');
    if (!ticket) {
      rejectUpgrade(socket, 403, 'Forbidden');
      return;
    }

    const consumed = consumeWsTicket(ticket);
    if (!consumed.ok || consumed.claims.room !== roomCode) {
      rejectUpgrade(socket, 403, 'Forbidden');
      return;
    }

    const found = await getActiveParticipant(roomCode, consumed.claims.sub);
    if (!found || found.participant.left_at || found.room.status !== 'active') {
      rejectUpgrade(socket, 403, 'Forbidden');
      return;
    }

    const actor: Actor = {
      participantId: found.participant.id,
      roomId: found.participant.room_id,
      roomCode,
      role: found.participant.role,
      displayName: found.participant.display_name,
      joinedAt: iso(found.participant.joined_at),
      roomStatus: found.room.status,
      leftAt: null,
    };

    wss.handleUpgrade(request, socket, head, (ws) => {
      void hub.attach(ws, actor).catch((error: unknown) => {
        console.error('Failed to attach WebSocket connection', error);
        try {
          ws.close(WS_CLOSE.invalidTicket, 'failed to attach');
        } catch {
          ws.terminate();
        }
      });
    });
  })().catch((error: unknown) => {
    console.error('WebSocket upgrade failed', error);
    rejectUpgrade(socket, 500, 'Internal Server Error');
  });
});

wss.on('error', (error) => {
  console.error('WebSocket server error', error);
});

server.listen(config.port, () => {
  hub.start();
  console.log(`WatchTogether backend listening on http://localhost:${config.port}`);
});

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection', reason);
});

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  console.log(`Received ${signal}, shutting down`);
  hub.stop();
  wss.close();
  server.close(() => {
    void closePool().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
