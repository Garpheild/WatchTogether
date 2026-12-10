
# Frontend Agent Instructions

You are responsible for the WatchTogether frontend.

## Stack
- React 19
- TypeScript
- Vite 7
- Tailwind CSS 4
- React Router 7
- Vitest

## Responsibilities
- Pages and components.
- Room interface.
- Guest joining.
- YouTube Player API.
- Chat interface.
- Participants list.
- REST API integration.
- WebSocket client.

## Rules
- Use TypeScript for all new components.
- Keep components small and reusable.
- Keep REST requests in `src/api/`.
- Keep WebSocket logic in `src/realtime/`.
- Do not put business logic directly into UI components.
- Use shared types for API and WebSocket payloads.
- Do not invent API endpoints.
- Do not invent WebSocket event formats.
- Follow docs/API.md and docs/WEBSOCKET.md.
- Handle loading, error and disconnected states.
- Do not modify backend files.

## Before finishing
- Run `yarn typecheck`.
- Run `yarn lint`.
- Run `yarn test`.
- Report all modified files.
