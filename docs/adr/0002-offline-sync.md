# ADR-0002: Offline conflict model and sync cursor

Status: accepted   Date: 2026-12-14

## Context
Teachers work a full day or more offline; two devices may record about the same class.

## Decision
- Evidence (observations), consent and audit are append-only with client-assigned ULIDs.
  Corrections are new rows with `supersedes_id`.
- One global, monotonic `server_seq` across all synced entities, issued from a locked
  counter row so commit order equals sequence order; pulls use `server_seq > cursor`.
- `POST /v1/sync` pushes first, then pulls; rejected items are returned and shown to the
  teacher, never dropped.
- Mutable entities (learner profile, plans) will use field-level LWW and a validated state
  machine when they become client-writable (Slice 2).

## Consequences
+ No conflicts for evidence; retries are idempotent.
− The counter row serialises writers. Fine at pilot scale; revisit (e.g. per-tenant
  counters or a commit-ordered change log) before district scale.
