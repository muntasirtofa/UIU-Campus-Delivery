-- Sign-in and private files, kept in PostgreSQL so that any host will do.
-- Only the API may use these: no grants to anon or authenticated, on purpose.
create schema accounts;

create table accounts.logins (
  id uuid primary key default gen_random_uuid(),
  email text unique not null check (email = lower(email)),
  password_hash text not null,
  created_at timestamptz not null default now()
);
alter table users add constraint users_login_fkey foreign key (id) references accounts.logins(id) on delete restrict;

create table accounts.sessions (
  token_hash text primary key,
  user_id uuid not null references accounts.logins(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index sessions_user_idx on accounts.sessions (user_id);

-- One row per request for an emailed code. The browser that asked keeps the row's id, and the code only works
-- together with it. A new account's details wait here, so nothing exists until the address is confirmed and
-- nobody can plant a password on somebody else's address.
create table accounts.email_codes (
  id uuid primary key default gen_random_uuid(),
  email text not null check (email = lower(email)),
  purpose text not null check (purpose in ('signup', 'reset')),
  code_hash text not null,
  attempts int not null default 0,
  sends int not null default 1,
  sent_at timestamptz not null default now(),
  expires_at timestamptz not null,
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index email_codes_email_idx on accounts.email_codes (email, created_at);
create index email_codes_created_idx on accounts.email_codes (created_at);

-- Student ID photos.
create table private.files (
  path text primary key,
  owner_id uuid not null references users(id) on delete cascade,
  data bytea not null,
  created_at timestamptz not null default now()
);
revoke all on private.files from public, anon, authenticated;
