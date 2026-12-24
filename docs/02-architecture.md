# 2. System Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[React SPA]
  end
  subgraph API["FastAPI (one deployable)"]
    R[REST routers] --> S[Services]
    H[WebSocket hub]
    W[Background worker]
    W --> S
  end
  PG[(PostgreSQL + RLS)]
  M[Mail server]
  N[Browser push services]
  UI -- HTTPS --> R
  UI <-- WSS --> H
  S -- SQL transactions --> PG
  PG -- LISTEN/NOTIFY --> H
  R -- codes --> M
  W -- encrypted messages --> N
  N -- notifications --> UI
```

A modular monolith: one API process, one SPA, one database. Module boundaries are Python packages, not network calls.

## Why it is shaped this way
- **NOTIFY inside the transaction.** Events are emitted with `pg_notify` in the same transaction as the change, so a rolled-back action can never be announced, and several API processes can run side by side without Redis.
- **Worker in the API process.** It works out when the next thing is due and sleeps until then, or until something is written. It takes a PostgreSQL advisory lock each tick, so only one instance works at a time. It publishes scheduled jobs, rotates offers, handles no-shows, expires jobs, auto-confirms, clears earnings and closes competitions.
- **PostgreSQL is the only service it needs**, plus a mail server for codes. Accounts and sessions are in the `accounts` schema and ID photos in `private.files`, which only the API can read. One backup covers everything, and moving hosts means moving one database.
- **Phone notifications go through a queue in the database.** `private.push_outbox` is filled in the same transaction as the change, and `push.py` sends what was committed. Failed messages are retried with growing pauses until they expire: a job offer after 45 seconds, most others after a day. Rows are taken with `SKIP LOCKED` and a lease, so several servers can share the work. After a crash a message may arrive twice, and its tag makes the second replace the first.
- **An address is confirmed before the account exists.** Sign-up details wait with an emailed code that only works in the browser that asked for it, so nobody can plant a password on somebody else's address. Codes last 10 minutes, allow 5 guesses, and are stored only as an HMAC.
- **An idle database can sleep.** The listener connects only while a WebSocket is open, idle connections close after two minutes, and a tab hidden for five minutes disconnects unless its user is a partner on duty.

## Consistency
| Risk | Guard |
|---|---|
| Two partners accept one job | Row lock on the request **and** a partial unique index on live assignments |
| Double credit | Unique `idempotency_key` on every ledger transaction |
| Balance drift | Balances change only through a trigger on ledger lines; a deferred constraint rejects any transaction that does not sum to zero |
| Edited history | Ledger and audit tables reject UPDATE and DELETE |
| Illegal status jump | Trigger checks a transition table |
| Double-submitted form | Client request id, unique per customer |

Lock order is always delivery → partner → wallets (by id), which rules out deadlocks between services.

## Security
- Phone notifications are encrypted for one browser (RFC 8291) and signed with a key derived from `APP_SECRET` (RFC 8292). The server only posts to the push services of Google, Mozilla, Apple and Microsoft, so a made-up device address cannot reach other machines. A device belongs to whoever is signed in on it, and signing out or resetting the password removes it.
- The API signs its own access tokens (HS256) after checking the password or session, and verifies them on every request; role and suspension are read from the database, never from the token.
- Signing out or resetting the password ends the session; a reset ends all of them. An access token already issued stays valid until it expires, at most 15 minutes.
- RLS is enabled on every table as a second barrier. Browsers have no database access; if a data API is ever opened, people could only *read* their own rows.
- Handover codes are derived with HMAC and never stored. Five wrong attempts lock entry for ten minutes.
- ID card images are kept in a table with no public access and are streamed only to admins, and each view is logged.

## Deployment
One container serves the web app and the API and applies migrations when it starts; `compose.yaml` adds PostgreSQL. More than one instance can run at once. The web app can also be hosted separately. The README has the steps.

GitHub Pages shows a static preview: the landing page, answered from a snapshot of the real rules and campus. `tools/check_preview.mjs` proves its prices equal the API's on every route.
