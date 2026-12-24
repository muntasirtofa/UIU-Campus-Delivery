# UIU Campus Delivery

Campus delivery for United International University. Students and staff send books, papers, food and parcels across campus, and verified students carry them and get paid.

A standalone product: one web app, one API, one PostgreSQL database.

| Side | What it covers |
|---|---|
| **Customer** | Send or schedule a delivery, live tracking, handover codes, chat, ratings, disputes, wallet and statements |
| **Partner** | Application with ID card, job marketplace, offers and holds, step-by-step routes, code or QR verification, earnings and withdrawals, community, competitions, badges, referrals |
| **Admin** | Live operations, manual assignment, partner approval, finance, cases, risk flags, campus editor, printable QR posters, rules, reports, audit log |

**Stack:** React, TypeScript, Tailwind, Three.js (React Three Fiber), GSAP, Motion and TanStack Query; FastAPI with REST and WebSockets; PostgreSQL with row level security, built for Supabase.

## Run it on your computer

You need Node.js 22 or newer, Python 3.12 or newer, and PostgreSQL 16 or newer. The commands are for Windows PowerShell, run from the project folder.

**1. Start a private database** (first time only: the `initdb` line)

```powershell
$env:Path += ";C:\Program Files\PostgreSQL\16\bin"
initdb -D .localdb -U postgres -A trust -E UTF8
pg_ctl -D .localdb -l .localdb.log -o "-p 54329 -c listen_addresses=127.0.0.1" -w start
```

**2. Set up the API**

```powershell
cd backend
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
Copy-Item .env.example .env
.venv\Scripts\python -c "import secrets; print(secrets.token_urlsafe(48))"
```

Paste the printed value into `backend\.env` as `APP_SECRET`, then create the tables and start the API:

```powershell
.venv\Scripts\python -m app.cli migrate
.venv\Scripts\python -m uvicorn app.main:app --port 8000
```

**3. Start the web app** in a second terminal

```powershell
cd frontend
npm install
npm run dev
```

Open http://localhost:5173. The API reference is at http://localhost:8000/docs.

### Accounts

Sign up in the app, then make yourself an administrator. This is deliberately only possible from the command line:

```powershell
.venv\Scripts\python -m app.cli make-admin you@bscse.uiu.ac.bd
```

To explore with sample people and deliveries instead, choose a password and run this against an empty development database. It creates `admin@`, `customer@`, `partner@`, `sadia@`, `mehedi@` and `farhana@demo.uiu.ac.bd`, and refuses to run in production.

```powershell
.venv\Scripts\python -m app.cli seed-demo --password <choose-one>
```

## Tests

From `backend`, with the database running:

```powershell
.venv\Scripts\python -m pytest
```

The tests use real PostgreSQL in separate `cd_test*` databases. They cover the delivery lifecycle, permissions, simultaneous actions (two partners taking one job, double payment) and the ledger. To run files at the same time, give each its own `TEST_DB`, such as `cd_test_races`.

Before pushing frontend changes, run `npm run build` in `frontend`. It type-checks as well.

## Deploy

> The Supabase sign-in and storage code is written but has not yet been run against a live project. Try it on a staging project first.

1. Create a Supabase project used only by this app, with a private storage bucket named `identity`.
2. Set these on the API host:

   | Variable | Value |
   |---|---|
   | `ENVIRONMENT` | `production` |
   | `DATABASE_URL` | The **session mode** connection string (port 5432). Realtime does not work on port 6543 |
   | `APP_SECRET` | A new random value. Changing it later invalidates open handover codes |
   | `AUTH_PROVIDER`, `STORAGE_PROVIDER` | `supabase` |
   | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | From the project's API settings. The service role key belongs only on the API |
   | `CORS_ORIGINS`, `APP_URL` | The web app's address |

3. Run `python -m app.cli migrate` once, then start `uvicorn app.main:app --host 0.0.0.0 --port 8000`. Never apply `supabase/local`; it imitates Supabase on plain PostgreSQL.
4. Build the web app with `VITE_API_URL` set to the API's address, and host `frontend/dist` anywhere static. Send unknown paths to `index.html`.
5. Sign up, then run `make-admin` for the first administrator.

Phone cameras and location only work over HTTPS (or on localhost).

## Project layout

```
backend/app/routers     HTTP and WebSocket endpoints
backend/app/services    Business rules: dispatch, ledger, pricing, rewards
backend/app/worker.py   Scheduled jobs, offer expiry, earnings release
frontend/src/pages      Customer, partner and admin screens
frontend/src/components Shared interface, 2D map, 3D campus
supabase/migrations     Tables, integrity rules, row level security, reference data
tools                   Campus geometry and documentation generators
docs                    Product and technical documentation
```

## Documentation

[PRD](docs/01-prd.md) · [Architecture](docs/02-architecture.md) · [Roles](docs/03-roles-permissions.md) · [Modules](docs/04-modules.md) · [ER diagrams](docs/05-er-diagram.md) · [Database schema](docs/06-database-schema.md) · [API](docs/07-api.md) · [Realtime events](docs/08-realtime-events.md) · [Design system](docs/09-design-system.md) · [Roadmap](docs/10-roadmap.md)

After a migration or route change, regenerate the ER, schema and API pages with `backend\.venv\Scripts\python tools\build_docs.py`.

## Not included yet

- **Online payment.** Top-ups are mobile money transfers that an admin checks, and withdrawals are paid by hand and recorded with a reference.
- **AI support.** Support is handled by people.
- **Password reset** works only with Supabase sign-in.
- **Building details need checking on site.** The floor count was taken from photos, and places marked "Check position" in the campus editor are estimates.

Campus map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the Open Database License.
