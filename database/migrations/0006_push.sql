-- Phone notifications (Web Push). Only the API may use these tables.

-- One row per browser that turned notifications on. The keys encrypt messages so that only that browser can read them.
create table private.push_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  endpoint text unique not null check (length(endpoint) <= 1000),
  p256dh text not null,
  auth text not null,
  new_jobs boolean not null default true,
  created_at timestamptz not null default now()
);
create index push_devices_user_idx on private.push_devices (user_id, created_at);

-- Messages waiting to be sent. They are written in the same transaction as the change they announce, so a rolled-back
-- action never reaches a phone and a crash loses nothing. Rows are deleted once sent.
create table private.push_outbox (
  id bigint generated always as identity primary key,
  device_id uuid not null references private.push_devices(id) on delete cascade,
  payload jsonb not null,
  urgency text not null check (urgency in ('normal', 'high')),
  attempts int not null default 0,
  next_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index push_outbox_next_idx on private.push_outbox (next_at);
create index push_outbox_device_idx on private.push_outbox (device_id);
revoke all on private.push_devices, private.push_outbox from public, anon, authenticated;

-- When partners were told that the job is up for grabs, so they hear about it once.
alter table delivery_requests add column announced_at timestamptz;
