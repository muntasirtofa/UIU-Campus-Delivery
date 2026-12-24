# 4. Module Breakdown

| Module | Backend | Frontend |
|---|---|---|
| Identity | `routers/auth.py`, `routers/me.py`, `auth_providers.py` | `pages/auth` |
| Customer | `routers/deliveries.py`, `services/deliveries.py` | `pages/customer` |
| Partner | `routers/partner.py` | `pages/partner` |
| Marketplace and dispatch | `services/dispatch.py`, `worker.py` | `pages/partner/Jobs` |
| Earnings and wallet | `routers/wallet.py`, `services/wallet.py`, `statements.py` | `pages/*/Wallet`, `Earnings` |
| Campus navigation | `campus.py`, `routers/campus.py` | `components/campus` |
| Community | `routers/community.py`, `services/rewards.py` | `pages/partner/Community` |
| Support and disputes | `routers/support.py` | `pages/Support` |
| Admin and operations | `routers/admin.py`, `services/risk.py` | `pages/admin` |

## Delivery state machine
```mermaid
stateDiagram-v2
  [*] --> scheduled
  [*] --> open
  scheduled --> open
  open --> assigned
  open --> expired
  assigned --> open: released / no-show
  assigned --> at_pickup
  at_pickup --> open: released
  at_pickup --> in_transit: pickup code
  in_transit --> at_dropoff
  at_dropoff --> delivered: drop-off code
  in_transit --> failed
  at_dropoff --> failed
  delivered --> completed: confirmed / auto
  delivered --> disputed
  completed --> disputed: while earnings pending
  failed --> refunded
  failed --> completed
  disputed --> completed
  disputed --> refunded
  scheduled --> cancelled
  open --> cancelled
  assigned --> cancelled
  at_pickup --> cancelled
```

## Matching score
Each available partner is scored 0–100 for a job: walk to pickup (45), performance (25), fairness — fewer jobs today (20), preferred zone (10). Partners who already declined, are at their job limit, do not carry the category or size, or are outside their working hours are excluded. Weights are settings.
