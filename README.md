# School Learning Platform — Stage 1 build

Monorepo for the Integrated School Learning & Education Decision Intelligence
Platform. Implements **Sprint 1 (walking skeleton)** of the build guide, with a
head start on Sprint 2 (governance spine) and Sprint 3 (Slice 1 workspace).

```
platform/
├─ apps/teacher-client/   React + TypeScript PWA, offline-first (IndexedDB + outbox)
├─ services/api/          FastAPI modular backend (SQLite locally, PostgreSQL for pilot)
├─ docs/adr/              Architecture decision records
└─ docker-compose.yml     Local PostgreSQL (RLS + append-only triggers)
```

## Run it

**Backend** (Python 3.10+):
```powershell
cd services/api
python -m venv .venv
.\.venv\Scripts\python -m pip install -r requirements.txt
.\.venv\Scripts\python -m app.seed                       # synthetic school, 2 classes, 60 learners
.\.venv\Scripts\python -m uvicorn --factory app.main:create_app --port 8000
```
API docs: http://127.0.0.1:8000/docs

**Teacher app** (Node 20+):
```powershell
cd apps/teacher-client
npm install
npm run dev            # http://localhost:5173  (proxies /v1 to the API)
# or: npm run build; npx vite preview --port 5173   (production build + offline service worker)
```
Sign in with `dev-teacher-meena` (Class 3A) or `dev-teacher-arjun` (3A and 3B).
All people and data are synthetic.

**Tests:**
```powershell
cd services/api; .\.venv\Scripts\python -m pytest -q
```

**PostgreSQL instead of SQLite:**
```powershell
docker compose up -d --wait
$env:DATABASE_URL = "postgresql+psycopg://platform:platform_dev_only@127.0.0.1:55432/platform"
# then seed and start the API as above; tests: $env:TEST_DATABASE_URL = $env:DATABASE_URL
```

## Try the offline loop
1. Sign in, open Class 3A, choose today's topic, tap a learner, record a note.
2. Turn the network off (DevTools → Network → Offline, or airplane mode). Record more notes.
   Each shows **Waiting to send**; nothing blocks.
3. Turn the network on. Notes send automatically (or press **Sync now**) and turn **Saved to server**.
4. Sign in as the other teacher of 3A on another browser profile: the notes appear there.

## What is built (mapped to the build guide)

| Guide requirement | Where |
|---|---|
| P1 Offline is the default | `teacher-client/src/offline/` — every write is local first; outbox drains on reconnect |
| P2 Evidence is immutable | `observation`, `consent`, `audit_log` reject UPDATE/DELETE via DB triggers; corrections supersede |
| P4 Privacy as a service | `X-Purpose-Code` required on every request (fails closed); one `authorize()` policy function; PostgreSQL RLS |
| P5 Teacher is the only write-authority | Only `teacher` role holds `evidence:write`; author is set by the server |
| §7 No scores or labels | Model has no score/rank/risk/diagnosis columns (asserted in a test) |
| §7.1 Client-assigned ULIDs | Idempotent create; lost-ack retries never duplicate |
| §8 API standards | `/v1`, RFC 9457 problem+json, `Idempotency-Key`, `X-Request-Id`, local time + offset preserved |
| §10 Sync protocol | `POST /v1/sync`: push then pull, global monotonic `server_seq` cursor, paging, visible rejections |
| §10.3 Two-device offline test in CI | `services/api/tests/test_sync.py` |
| Shared-device mode | One local database per user; "remove my data" only offered when nothing is unsent |
| §16 CSV-first integration | Roster CSV import (head teacher) |
| Slice 2 Respond (sprint 4) | `teacher-client/src/respond.ts` rules on the device; `services/api/app/respond.py` validates decisions; see ADR-0003 |

## Hosting and CI/CD

Live demo (synthetic data, demo sign-in): https://classroom.154-61-69-151.sslip.io

`.github/workflows/ci-cd.yml` runs on every push and pull request:

1. **API tests**: `pytest` on Python 3.13, the same version as the server.
2. **Web**: `tsc --noEmit` and `vite build`.
3. **Deploy**: pushes to `main` only, after both pass. The workflow
   - uploads the build and API code to `/srv/classroom-release` as `gh-deploy`;
   - runs `sudo /usr/local/sbin/classroom-deploy`, the only command that user may run as root;
   - smoke-tests `/health`, the app shell and the API.

Server layout (set up once by `deploy/bootstrap.sh`):
- `classroom-api.service` runs uvicorn on `127.0.0.1:8140` as the `classroom` user.
- The database is SQLite at `/opt/classroom/data/classroom.db`. The first deploy seeds it, and later deploys keep it.
- nginx serves `/var/www/classroom` and proxies `/v1/` and `/health` to the API.
- The Let's Encrypt certificate is renewed by certbot.

GitHub settings:
- Secrets: `DEPLOY_SSH_KEY`, `DEPLOY_KNOWN_HOSTS` and `DEPLOY_HOST`.
- Variable: `APP_URL`.

To reset the demo data, run `rm /opt/classroom/data/classroom.db` on the server, then re-run the workflow.

## Known limits of this step (deliberate)
- **Auth is dev-only bearer codes.** Replace with an OIDC provider and an offline PIN (guide §5.1, §15.1).
- **Only observations sync upward.** Learner-profile edits (field-level LWW) and plans (state machine) come with Slice 2.
- **Consent ledger table exists; consent endpoints and enforcement are Sprint 2.**
- **Roster CSV import, Indic font bundling, local-store encryption** are not done yet.
- The PostgreSQL path (RLS, triggers) is written but was not exercised in this session (Docker Desktop was not running).
