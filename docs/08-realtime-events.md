# 8. Realtime Events

REST changes data. The WebSocket only says *what changed*, and the client refetches it through REST, so permissions are checked in one place.

```mermaid
sequenceDiagram
  participant C as Customer
  participant A as API
  participant P as PostgreSQL
  participant H as WebSocket hub
  participant D as Partner
  C->>A: POST /deliveries
  A->>P: insert, hold payment, pg_notify
  A->>P: commit
  P-->>H: NOTIFY campus_events
  H-->>D: market.changed
  D->>A: GET /partner/jobs
  D->>A: POST /partner/jobs/{id}/accept
  A->>P: row lock, assign, pg_notify, commit
  P-->>H: NOTIFY campus_events
  H-->>C: delivery.updated
```

Notifications are sent inside the transaction, so PostgreSQL delivers them only after a commit. A rolled-back action is never announced, and every API process hears every event.

## When the page is closed

Everything sent as a `notification` event, plus chat messages and new open jobs, also goes to the devices where the person turned on phone notifications. The service worker, `frontend/public/sw.js`, stays silent while the app is on screen, because the event already shows there. Safari is the exception: it cancels the subscription of a site that receives a message without showing it.

| Message | Who | Worth sending for |
|---|---|---|
| Job offer | the partner it is held for | the offer time |
| New job | partners on duty who carry that kind and size and left "New jobs" on, once per job | 10 minutes |
| Chat | the other person | 1 hour |
| Everything else | the person concerned | 24 hours |

## Connecting

1. Open `/api/v1/ws` (`wss://` in production).
2. Send `{"token": "<access token>"}` within 10 seconds. The token is never placed in the URL, where access logs would keep it.
3. Wait for `{"type": "ready"}`.
4. Send any text every 25 seconds. The server drops a socket that stays silent for 60 seconds. For an online partner the heartbeat also keeps them marked as present.

| Close code | Meaning | What the client does |
|---|---|---|
| 4401 | Token missing, invalid or expired | Refreshes the session, then reconnects |
| 4403 | Account suspended | Stops, and shows the suspension notice |
| 4000 | Role or status changed | Reconnects to get its new channels |
| 1013 | The database cannot be reached | Retries like network trouble |
| other | Network trouble | Retries after 1, 2, 4 and up to 20 seconds, then refetches everything |

## Channels

The server picks the channels; a client cannot ask for one.

| Channel | Who hears it |
|---|---|
| `user:<id>` | That person, on every open tab |
| `partners` | Approved partners |
| `admins` | Administrators |

## Events

Every message is `{"type": ..., "data": {...}}`.

| Type | Sent to | Data | Sent when |
|---|---|---|---|
| `delivery.updated` | customer, assigned partner, admins | `id`, `status` | A delivery is created or changes status |
| `market.changed` | partners, admins; the offered partner | `id` | A job is published, offered, held, released or taken |
| `tracking` | customer, admins | `id`, `x`, `y`, `source` | The partner's position changes during a job. `x` and `y` are metres on the campus plan |
| `message` | customer and assigned partner | `id`, `from`, `to`, `body` | A chat message is sent. `body` is cut at 120 characters |
| `notification` | one person | `id`, `kind`, `title`, `body`, `link` | Something needs their attention, including money movements |
| `partner.availability` | that partner, admins | `id`, `online` | A partner goes online or offline |
| `ticket.updated` | the person who opened it, admins | `id` | A support case or dispute changes |
| `feed.changed` | partners, admins | `id` | A post, like or comment changes |
| `campus.changed` | partners, admins | | A place or path is edited |
| `account.changed` | that person | | Role, approval or suspension changes. The socket then closes with 4000 |
| `ready` | the connecting client | | The connection is accepted |
| `resync` | everyone | | The API lost and regained its database listener, so clients refetch everything |

Emit events with `emit(conn, channels, type, data)` from `backend/app/events.py`, always on the connection that holds the transaction. The browser side is `frontend/src/lib/live.ts`.

`LISTEN` needs a direct database connection. Transaction poolers do not support it, and the API refuses to start with the usual pooler addresses.

The API listens only while someone is connected, so an idle database can sleep. `ready` is sent once the listener is running, so nothing after it is missed. A tab that has been hidden for five minutes disconnects and catches up when it is opened again, except for partners on duty.
