# ADR-0001: Stage 1 technology stack

Status: accepted (pending Stage 0 validation)   Date: 2026-12-14

## Context
Build guide §5 recommends a PWA client and a modular backend, chosen by team strength,
with PostgreSQL + RLS as the primary store and data on sovereign infrastructure.

## Decision
- Client: React + TypeScript PWA (Vite), IndexedDB via `idb`. Android wrapper (Capacitor) later.
- Backend: Python + FastAPI, SQLAlchemy 2, one deployable with module boundaries.
  Python chosen because the Stage 2 AI/ML work will share the language.
- Database: PostgreSQL with row-level security in pilot; SQLite for local development and fast CI.
- Identity: dev bearer codes now; OIDC provider to be adopted (not built).

## Consequences
+ One language across API and ML; fast tests on SQLite.
− SQLite does not enforce RLS, so tenant isolation is also checked in the policy function
  (defence in depth). CI must also run against PostgreSQL before Gate 1.
− Background sync and camera capture must be verified on the reference Android device in
  the wrapper; a browser alone cannot guarantee them.
