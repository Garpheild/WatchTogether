import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

/**
 * Optional integration test. Skipped unless TEST_DATABASE_URL points to a
 * database with the migrations already applied.
 */
describe.skipIf(!testDatabaseUrl)('REST integration', () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.APP_SECRET_KEY = 'integration-test-secret';
    const { createApp } = await import('../src/http/app.js');
    server = createServer(createApp());
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}/api/v1`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const { closePool } = await import('../src/db.js');
    await closePool();
  });

  it('creates a room, joins a member and closes the room', async () => {
    const created = await fetch(`${baseUrl}/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        display_name: 'Integration Owner',
        title: 'Integration',
        video_url: 'https://youtu.be/dQw4w9WgXcQ',
      }),
    });
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as {
      room: { room_code: string };
      playback: { video_id: string };
      you: { role: string };
      access_token: string;
    };
    expect(createdBody.playback.video_id).toBe('dQw4w9WgXcQ');
    expect(createdBody.you.role).toBe('owner');
    expect(createdBody.access_token).toMatch(/^wt_/);

    const roomCode = createdBody.room.room_code;
    const joined = await fetch(`${baseUrl}/rooms/${roomCode}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ display_name: 'Integration Member' }),
    });
    expect(joined.status).toBe(201);
    const joinedBody = (await joined.json()) as {
      access_token: string;
      participants: unknown[];
    };
    expect(joinedBody.participants).toHaveLength(2);

    const detail = await fetch(`${baseUrl}/rooms/${roomCode}`, {
      headers: { Authorization: `Bearer ${joinedBody.access_token}` },
    });
    expect(detail.status).toBe(200);
    const detailBody = (await detail.json()) as Record<string, unknown>;
    expect(detailBody).not.toHaveProperty('access_token');

    const ticket = await fetch(`${baseUrl}/rooms/${roomCode}/ws-ticket`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${joinedBody.access_token}` },
    });
    expect(ticket.status).toBe(200);
    expect((await ticket.json()) as { ticket: string }).toHaveProperty('ticket');

    const closed = await fetch(`${baseUrl}/rooms/${roomCode}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${createdBody.access_token}` },
    });
    expect(closed.status).toBe(204);

    const closedAgain = await fetch(`${baseUrl}/rooms/${roomCode}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${createdBody.access_token}` },
    });
    expect(closedAgain.status).toBe(204);
  });
});
