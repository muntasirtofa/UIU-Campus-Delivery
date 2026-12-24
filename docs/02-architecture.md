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
  subgraph Supabase
    PG[(PostgreSQL + RLS)]
    AU[Auth]
    ST[Storage]
  end
  UI -- HTTPS --> R
  UI <-- WSS --> H
  S -- SQL transactions --> PG
  PG -- LISTEN/NOTIFY --> H
  R --> AU
  S --> ST
```

A modular monolith: one API process, one SPA, one database. Module boundaries are Python packages, not network calls.

## Why it is shaped this way
- **NOTIFY inside the transaction.** Events are emitted with `pg_notify` in the same transaction as the change, so a rolled-back action can never be announced, and several API processes can run side by side without Redis.
- **Worker in the API process.** It takes a PostgreSQL advisory lock each tick, so only one instance works at a time. It publishes scheduled jobs, rotates offers, handles no-shows, expires jobs, auto-confirms, clears earnings and closes competitions.
- **Providers.** `AuthProvider` and `StorageProvider` each have a Supabase and a local implementation, chosen by environment. Local mode stores users in the same `auth.users` shape Supabase uses, so migrations are identical. The API refuses to start in production with local auth.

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
- JWT verified on every request (HS256 locally, Supabase JWKS in production); role and suspension are read from the database, never from the token.
- RLS is enabled on every table. Clients can only *read* their own rows through the Supabase Data API; every write goes through FastAPI.
- Handover codes are derived with HMAC and never stored. Five wrong attempts lock entry for ten minutes.
- ID card images live in a private bucket and are streamed only to admins.

## Deployment
Frontend: any static host. API: any container host with one or more instances. Database/Auth/Storage: a Supabase project dedicated to this product.
