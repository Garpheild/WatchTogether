import 'dotenv/config';

import pg from 'pg';

const { Pool, types } = pg;

// node-postgres returns BIGINT/COUNT as strings by default. Message ids and
// counts fit comfortably into JS numbers for this application.
types.setTypeParser(20, (value: string) => Number.parseInt(value, 10));

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
});

export type Queryable = Pick<pg.PoolClient, 'query'>;

export async function withTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function closePool(): Promise<void> {
  await pool.end();
}
