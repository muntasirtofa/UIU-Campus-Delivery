# UIU Campus Delivery

Campus delivery for United International University. Students and staff send books, papers, food and parcels across campus, and verified students carry them and get paid.

A standalone product: one web app, one API, one PostgreSQL database.

| Side | What it covers |
|---|---|
| **Customer** | Send or schedule a delivery, live tracking, phone notifications, handover codes, chat, ratings, disputes, wallet and statements |
| **Partner** | Application with ID card, job marketplace, offers and holds, step-by-step routes, code or QR verification, earnings and withdrawals, community, competitions, badges, referrals |
| **Admin** | Live operations, manual assignment, partner approval, finance, cases, risk flags, campus editor, printable QR posters, rules, reports, audit log |

**Stack:** React, TypeScript, Tailwind, Three.js (React Three Fiber), GSAP, Motion and TanStack Query; FastAPI with REST and WebSockets; PostgreSQL with row level security. Sign-in and private files live in the same database, so it runs on any host.

## Run it from GitHub

**See the site.** The *Website* workflow publishes the landing page to GitHub Pages, with the 3D campus and the real price calculator. It has no server, so accounts and deliveries are not open there.

1. Pages needs a public repository, or a paid GitHub plan for a private one.
2. In the repository, open **Settings > Pages** and set **Source** to **GitHub Actions**.
3. Open **Actions > Website > Run workflow**. Later pushes to `main` publish by themselves.

The address is `https://<your-user-name>.github.io/UIU-Campus-Delivery/`.

**Use the whole app.** A GitHub codespace runs everything, with sample people and deliveries, in a computer GitHub lends you. It works for a private repository too.

1. On the repository page, choose **Code > Codespaces > Create codespace on main**. The first start takes several minutes.
2. When the terminal says it is running, open port 8000 from the **Ports** tab.
3. Sign in as `customer@demo.uiu.ac.bd`, `partner@demo.uiu.ac.bd` or `admin@demo.uiu.ac.bd` with the password shown in the terminal.

Only you can open that address. Stop the codespace when you finish, because it uses your free monthly hours.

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

The tests use real PostgreSQL in separate `cd_test*` databases. They cover the delivery lifecycle, permissions, simultaneous actions (two partners taking one job, double payment), the ledger and phone notifications. To run files at the same time, give each its own `TEST_DB`, such as `cd_test_races`.

Before pushing frontend changes, run `npm run build` in `frontend`. It type-checks as well.

## Host it

You need a server that keeps running, PostgreSQL 16 or newer, and a mail server. Nothing is tied to one company.

**Everything on one server with Docker**

1. Copy `.env.example` to `.env` and fill it in, with `ENVIRONMENT=production`.
2. Run `docker compose up --build --detach`. This starts PostgreSQL and the app on port 8000, and creates the tables.
3. Put HTTPS in front of it, with Caddy, nginx or your host's own proxy. Phone cameras, location and notifications only work over HTTPS.
4. Sign up in the app, then make yourself the administrator: `docker compose exec app python -m app.cli make-admin you@bscse.uiu.ac.bd`
5. Back up the database. It holds everything, ID photos included: `docker compose exec db pg_dump -U campus campus_delivery > backup.sql`

**A hosting service with its own PostgreSQL.** Deploy the `Dockerfile` and set these. The app creates its tables when it starts.

| Variable | Value |
|---|---|
| `ENVIRONMENT` | `production` |
| `DATABASE_URL` | The direct connection string, for a user that may create roles. A transaction pooler does not support live updates |
| `APP_SECRET` | At least 32 random characters. Changing it later invalidates open handover codes, and each device gets notifications again only after its owner next opens the app |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM` | Your mail server. Sign-up and password reset send codes through it |

**The website somewhere else, such as Vercel or GitHub Pages.** Host the API as above and set its `CORS_ORIGINS` to the website's address without a path. For Vercel, use `frontend` as the project folder and set `VITE_API_URL` to the API's address. For GitHub Pages, add that address as the repository variable `API_URL`. The API itself does not fit Vercel functions, because it keeps WebSocket connections open and runs scheduled work.

Put the API close to the database. When nobody is connected and nothing is due, the app sends no queries, so a database that sleeps when idle can do so.

## Phone notifications

People turn them on under **Account**, or partners under **Profile**, and "Send a test" checks that they arrive. They work with the page closed and need no outside account or setup, only HTTPS and a server that may make outgoing HTTPS requests.

- **Android and computers:** Chrome, Edge and Firefox.
- **iPhone and iPad:** the site must be added to the Home Screen first. The app shows how.

Partners on duty hear about new jobs that fit what they carry. Handover codes are never put in a notification.

## Project layout

```
backend/app/routers     HTTP and WebSocket endpoints
backend/app/services    Business rules: dispatch, ledger, pricing, rewards
backend/app/worker.py   Scheduled jobs, offer expiry, earnings release
backend/app/push.py     Phone notifications
frontend/src/pages      Customer, partner and admin screens
frontend/src/components Shared interface, 2D map, 3D campus
database/migrations     Tables, integrity rules, row level security, reference data
tools                   Campus geometry and documentation generators
docs                    Product and technical documentation
.devcontainer           Runs the whole app in a GitHub codespace
.github/workflows       Tests, and the GitHub Pages site
```

## Documentation

[PRD](docs/01-prd.md) · [Architecture](docs/02-architecture.md) · [Roles](docs/03-roles-permissions.md) · [Modules](docs/04-modules.md) · [ER diagrams](docs/05-er-diagram.md) · [Database schema](docs/06-database-schema.md) · [API](docs/07-api.md) · [Realtime events](docs/08-realtime-events.md) · [Design system](docs/09-design-system.md) · [Roadmap](docs/10-roadmap.md)

After a migration or route change, regenerate the ER, schema and API pages with `backend\.venv\Scripts\python tools\build_docs.py`. After changing prices, rules or the campus, run `tools\build_preview.py` the same way, then `node tools\check_preview.mjs`.

## Not included yet

- **Online payment.** Top-ups are mobile money transfers that an admin checks, and withdrawals are paid by hand and recorded with a reference.
- **AI support.** Support is handled by people.
- **Password reset** needs a mail server. Without one, which is only allowed in development, sign-up skips the email code.
- **Notifications on real phones are untested.** They were tested in Edge on Windows, through Microsoft's push service.
- **Building details need checking on site.** The floor count was taken from photos, and places marked "Check position" in the campus editor are estimates.

Campus map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the Open Database License.
