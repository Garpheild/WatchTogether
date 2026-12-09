import { config as loadEnv } from 'dotenv';

loadEnv();

function parseOrigins(): string[] {
  const raw = process.env.CORS_ORIGINS ?? process.env.CORS_ORIGIN ?? 'http://localhost:5173';
  return raw
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
}

function parseInteger(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export const config = {
  port: parseInteger(process.env.PORT, 8000),
  databaseUrl:
    process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/watchtogether',
  corsOrigins: parseOrigins(),
  appSecretKey: process.env.APP_SECRET_KEY ?? 'dev-insecure-secret-change-me',
  wsTicketTtlSeconds: parseInteger(process.env.WS_TICKET_TTL_SECONDS, 60),
  version: '1.0.0',
  bodyLimit: '16kb',
  wsMaxPayloadBytes: 4096,
  wsGracePeriodMs: 15_000,
  wsHeartbeatIntervalMs: 25_000,
  wsPongTimeoutMs: 10_000,
} as const;
