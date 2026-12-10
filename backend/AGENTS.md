
# Backend Agent Instructions

You are responsible for the WatchTogether backend.

## Stack
- Node.js 22
- TypeScript
- Express 5
- Zod
- PostgreSQL 16 via `pg`
- WebSocket via `ws`
- Vitest

## Responsibilities
- REST API.
- Database access and SQL migrations.
- Room management.
- Guest tokens.
- Business logic.
- Chat message persistence.

## Rules
- Use Zod schemas from `src/schemas.ts` for all input.
- Use parameterized `pg` queries; never concatenate SQL.
- Use SQL migration files in `migrations/`, applied by `scripts/migrate.mjs`.
- Keep route handlers thin; put business logic in `src/services/`.
- Validate all incoming data.
- Never expose raw guest tokens.
- Follow docs/DATABASE.md.
- Follow docs/API.md.
- Coordinate database changes with the real-time developer.
- Do not modify frontend files.
- Do not independently rewrite WebSocket logic.

## Before finishing
- Run `yarn typecheck`.
- Run `yarn test`.
- Check database operations.
- Check authorization.
- Report all modified files.
