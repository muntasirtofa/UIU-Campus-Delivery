-- UIU Campus Delivery: tables, keys, constraints and indexes.
-- Money is stored as integer poisha (1 taka = 100 poisha).

create type user_role as enum ('member','admin');
create type partner_status as enum ('pending','approved','rejected','suspended');
create type delivery_status as enum ('scheduled','open','assigned','at_pickup','in_transit','at_dropoff',
  'delivered','completed','cancelled','expired','failed','disputed','refunded');
create type assignment_status as enum ('offered','reserved','accepted','rejected','expired','released','completed','cancelled','failed');
create type assignment_source as enum ('marketplace','reserve','auto','admin');
create type package_category as enum ('document','book','stationery','food','electronics','clothing','other');
create type package_size as enum ('envelope','small','medium','large');
create type delivery_priority as enum ('normal','express','urgent');
create type wallet_kind as enum ('customer','partner_available','partner_pending',
  'sys_escrow','sys_revenue','sys_promotions','sys_cash','sys_payouts');
create type txn_kind as enum ('topup','hold','refund','settlement','settlement_reversal','resolution','cancellation_fee',
  'clearance','bonus','withdrawal_request','withdrawal_paid','withdrawal_returned','adjustment');

-- identity ------------------------------------------------------------------
create table users (
  id uuid primary key,  -- same id as accounts.logins, added in 0005
  email text not null unique,
  full_name text not null check (char_length(full_name) between 2 and 80),
  phone text check (phone ~ '^\+?[0-9]{10,15}$'),
  role user_role not null default 'member',
  is_suspended boolean not null default false,
  suspended_reason text,
  created_at timestamptz not null default now()
);
create index users_created_idx on users (created_at desc);

create table customer_profiles (
  user_id uuid primary key references users(id) on delete restrict,
  rating_sum int not null default 0,
  rating_count int not null default 0,
  delivery_count int not null default 0
);

-- campus --------------------------------------------------------------------
create table campus_zones (
  id smallint generated always as identity primary key,
  code text not null unique,
  name text not null,
  is_active boolean not null default true
);
create table campus_buildings (
  id smallint generated always as identity primary key,
  code text not null unique,
  name text not null,
  footprint jsonb not null,
  floor_min smallint not null default 0,
  floor_max smallint not null default 0,
  check (floor_min <= floor_max)
);
create table campus_nodes (
  id text primary key,
  x real not null,
  y real not null,
  is_indoor boolean not null default false
);
create table campus_edges (
  a text not null references campus_nodes(id) on delete cascade,
  b text not null references campus_nodes(id) on delete cascade,
  length_m real not null check (length_m > 0),
  is_open boolean not null default true,
  primary key (a,b),
  check (a < b)
);
create table delivery_locations (
  id int generated always as identity primary key,
  code text not null unique check (code ~ '^[A-Z0-9-]{2,24}$'),
  name text not null,
  kind text not null check (kind in ('gate','wing','food','library','office','lab','classroom','outdoor','transport')),
  zone_id smallint not null references campus_zones(id),
  building_id smallint references campus_buildings(id),
  node_id text not null references campus_nodes(id),
  fixed_floor smallint,
  is_active boolean not null default true,
  position_verified boolean not null default false,
  created_at timestamptz not null default now()
);
create index delivery_locations_zone_idx on delivery_locations (zone_id);
create index delivery_locations_building_idx on delivery_locations (building_id);
create index delivery_locations_node_idx on delivery_locations (node_id);

-- partners ------------------------------------------------------------------
create table delivery_partners (
  user_id uuid primary key references users(id) on delete restrict,
  status partner_status not null default 'pending',
  student_id text not null check (student_id ~ '^[0-9]{6,14}$'),
  department text not null,
  id_card_path text not null,
  motivation text,
  is_online boolean not null default false,
  online_since timestamptz,
  last_seen_at timestamptz,
  last_x real, last_y real, last_node_id text references campus_nodes(id) on delete set null,
  categories package_category[] not null default array['document','book','stationery','food','electronics','clothing','other']::package_category[],
  max_size package_size not null default 'large',
  preferred_zones smallint[] not null default '{}',
  working_hours jsonb not null default '[]',
  accepts_offers boolean not null default true,
  referral_code text not null unique,
  rating_sum int not null default 0,
  rating_count int not null default 0,
  completed_count int not null default 0,
  performance_score smallint not null default 70 check (performance_score between 0 and 100),
  reviewed_by uuid references users(id),
  reviewed_at timestamptz,
  review_note text,
  applied_at timestamptz not null default now(),
  check (not is_online or status = 'approved')
);
create unique index delivery_partners_student_uq on delivery_partners (student_id) where status <> 'rejected';
create index delivery_partners_status_idx on delivery_partners (status, applied_at);
create index delivery_partners_online_idx on delivery_partners (user_id) where is_online;
create index delivery_partners_node_idx on delivery_partners (last_node_id);
create index delivery_partners_reviewer_idx on delivery_partners (reviewed_by);

-- deliveries ----------------------------------------------------------------
create table delivery_requests (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  client_request_id uuid not null,
  customer_id uuid not null references users(id) on delete restrict,
  partner_id uuid references delivery_partners(user_id) on delete restrict,
  status delivery_status not null,
  category package_category not null,
  size package_size not null,
  description text not null check (char_length(description) between 3 and 300),
  instructions text check (char_length(instructions) <= 500),
  declared_value bigint not null default 0 check (declared_value >= 0),
  pickup_location_id int not null references delivery_locations(id),
  pickup_floor smallint not null default 0,
  pickup_room text check (char_length(pickup_room) <= 40),
  pickup_contact text check (char_length(pickup_contact) <= 80),
  dropoff_location_id int not null references delivery_locations(id),
  dropoff_floor smallint not null default 0,
  dropoff_room text check (char_length(dropoff_room) <= 40),
  recipient_name text not null check (char_length(recipient_name) between 2 and 80),
  recipient_phone text not null check (recipient_phone ~ '^\+?[0-9]{10,15}$'),
  priority delivery_priority not null default 'normal',
  scheduled_for timestamptz,
  distance_m int not null check (distance_m >= 0),
  eta_minutes int not null check (eta_minutes > 0),
  difficulty smallint not null check (difficulty between 1 and 3),
  charge bigint not null check (charge > 0),
  commission bigint not null check (commission >= 0),
  reward bigint not null check (reward > 0),
  price_breakdown jsonb not null,
  offer_round smallint not null default 0,
  code_version smallint not null default 0,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  published_at timestamptz,
  assigned_at timestamptz,
  pickup_arrived_at timestamptz,
  picked_up_at timestamptz,
  dropoff_arrived_at timestamptz,
  delivered_at timestamptz,
  completed_at timestamptz,
  closed_at timestamptz,
  close_reason text,
  unique (customer_id, client_request_id),
  check (charge = commission + reward),
  check (partner_id is distinct from customer_id),
  check ((pickup_location_id, pickup_floor, coalesce(pickup_room,'')) is distinct from (dropoff_location_id, dropoff_floor, coalesce(dropoff_room,''))),
  check (status not in ('assigned','at_pickup','in_transit','at_dropoff','delivered','completed','failed','disputed') or partner_id is not null),
  check (status not in ('scheduled','open') or partner_id is null)
);
create index delivery_requests_customer_idx on delivery_requests (customer_id, created_at desc);
create index delivery_requests_partner_idx on delivery_requests (partner_id, created_at desc) where partner_id is not null;
create index delivery_requests_status_idx on delivery_requests (status, expires_at);
create index delivery_requests_created_idx on delivery_requests (created_at desc);
create index delivery_requests_pickup_idx on delivery_requests (pickup_location_id);
create index delivery_requests_dropoff_idx on delivery_requests (dropoff_location_id);

create table delivery_assignments (
  id bigint generated always as identity primary key,
  delivery_id uuid not null references delivery_requests(id) on delete restrict,
  partner_id uuid not null references delivery_partners(user_id) on delete restrict,
  source assignment_source not null,
  status assignment_status not null,
  score real,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  ended_at timestamptz,
  reason text,
  check (status not in ('offered','reserved') or expires_at is not null)
);
-- The guarantee behind "one job, one partner".
create unique index delivery_assignments_one_live on delivery_assignments (delivery_id) where status in ('offered','reserved','accepted');
create index delivery_assignments_partner_idx on delivery_assignments (partner_id, created_at desc);
create index delivery_assignments_delivery_idx on delivery_assignments (delivery_id);
create index delivery_assignments_expiry_idx on delivery_assignments (expires_at) where status in ('offered','reserved');

create table delivery_events (
  id bigint generated always as identity primary key,
  delivery_id uuid not null references delivery_requests(id) on delete restrict,
  status delivery_status not null,
  actor_id uuid references users(id),
  note text,
  created_at timestamptz not null default now()
);
create index delivery_events_delivery_idx on delivery_events (delivery_id, id);
create index delivery_events_actor_idx on delivery_events (actor_id);

create table delivery_tracking (
  id bigint generated always as identity primary key,
  delivery_id uuid not null references delivery_requests(id) on delete cascade,
  partner_id uuid not null references delivery_partners(user_id) on delete cascade,
  x real not null, y real not null,
  source text not null check (source in ('gps','checkin','status')),
  created_at timestamptz not null default now()
);
create index delivery_tracking_delivery_idx on delivery_tracking (delivery_id, id desc);
create index delivery_tracking_partner_idx on delivery_tracking (partner_id);

create table delivery_code_attempts (
  id bigint generated always as identity primary key,
  delivery_id uuid not null references delivery_requests(id) on delete cascade,
  partner_id uuid not null references delivery_partners(user_id) on delete cascade,
  kind text not null check (kind in ('pickup','dropoff')),
  succeeded boolean not null,
  created_at timestamptz not null default now()
);
create index delivery_code_attempts_idx on delivery_code_attempts (delivery_id, kind, created_at desc);
create index delivery_code_attempts_partner_idx on delivery_code_attempts (partner_id);

create table delivery_messages (
  id bigint generated always as identity primary key,
  delivery_id uuid not null references delivery_requests(id) on delete cascade,
  sender_id uuid not null references users(id),
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index delivery_messages_delivery_idx on delivery_messages (delivery_id, id);
create index delivery_messages_sender_idx on delivery_messages (sender_id);

create table delivery_ratings (
  id bigint generated always as identity primary key,
  delivery_id uuid not null references delivery_requests(id) on delete restrict,
  rater_id uuid not null references users(id),
  ratee_id uuid not null references users(id),
  stars smallint not null check (stars between 1 and 5),
  comment text check (char_length(comment) <= 500),
  created_at timestamptz not null default now(),
  unique (delivery_id, rater_id),
  check (rater_id <> ratee_id)
);
create index delivery_ratings_ratee_idx on delivery_ratings (ratee_id, created_at desc);
create index delivery_ratings_rater_idx on delivery_ratings (rater_id);

-- money: double-entry ledger ------------------------------------------------
create table delivery_wallets (
  id bigint generated always as identity primary key,
  kind wallet_kind not null,
  owner_id uuid references users(id) on delete restrict,
  balance bigint not null default 0,
  created_at timestamptz not null default now(),
  unique nulls not distinct (kind, owner_id),
  check ((kind::text like 'sys\_%') = (owner_id is null)),
  -- Only cash-in-hand and the promotions budget may run below zero.
  constraint wallet_not_negative check (balance >= 0 or kind in ('sys_cash','sys_promotions'))
);
create index delivery_wallets_owner_idx on delivery_wallets (owner_id);

create table wallet_transactions (
  id bigint generated always as identity primary key,
  kind txn_kind not null,
  idempotency_key text not null unique,
  delivery_id uuid references delivery_requests(id) on delete restrict,
  memo text not null,
  created_by uuid references users(id),
  created_at timestamptz not null default now()
);
create index wallet_transactions_delivery_idx on wallet_transactions (delivery_id);
create index wallet_transactions_created_idx on wallet_transactions (created_at desc);
create index wallet_transactions_actor_idx on wallet_transactions (created_by);

create table wallet_entries (
  id bigint generated always as identity primary key,
  transaction_id bigint not null references wallet_transactions(id) on delete restrict,
  wallet_id bigint not null references delivery_wallets(id) on delete restrict,
  amount bigint not null check (amount <> 0),
  balance_after bigint not null,
  unique (transaction_id, wallet_id)
);
create index wallet_entries_wallet_idx on wallet_entries (wallet_id, id desc);

create table delivery_earnings (
  id bigint generated always as identity primary key,
  delivery_id uuid not null references delivery_requests(id) on delete restrict,
  partner_id uuid not null references delivery_partners(user_id) on delete restrict,
  amount bigint not null check (amount > 0),
  status text not null default 'pending' check (status in ('pending','held','available','reversed')),
  clears_at timestamptz not null,
  created_at timestamptz not null default now()
);
create unique index delivery_earnings_one_live on delivery_earnings (delivery_id) where status <> 'reversed';
create index delivery_earnings_partner_idx on delivery_earnings (partner_id, created_at desc);
create index delivery_earnings_clearing_idx on delivery_earnings (clears_at) where status = 'pending';

create table topup_requests (
  id bigint generated always as identity primary key,
  customer_id uuid not null references users(id) on delete restrict,
  amount bigint not null check (amount > 0),
  method text not null check (method in ('bkash','nagad','rocket','desk')),
  reference text not null check (char_length(reference) between 4 and 40),
  sender_number text,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  reviewed_by uuid references users(id),
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz not null default now()
);
create unique index topup_reference_uq on topup_requests (method, upper(reference)) where status <> 'rejected';
create index topup_requests_customer_idx on topup_requests (customer_id, created_at desc);
create index topup_requests_status_idx on topup_requests (status, created_at);
create index topup_requests_reviewer_idx on topup_requests (reviewed_by);

create table withdrawal_requests (
  id bigint generated always as identity primary key,
  partner_id uuid not null references delivery_partners(user_id) on delete restrict,
  amount bigint not null check (amount > 0),
  method text not null check (method in ('bkash','nagad','rocket','desk')),
  account_number text,
  status text not null default 'pending' check (status in ('pending','paid','rejected','cancelled')),
  payout_reference text,
  reviewed_by uuid references users(id),
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz not null default now(),
  check (method = 'desk' or account_number ~ '^01[0-9]{9}$'),
  check (status <> 'paid' or payout_reference is not null),
  check (reviewed_by is distinct from partner_id or status = 'cancelled')
);
create unique index withdrawal_one_pending on withdrawal_requests (partner_id) where status = 'pending';
create index withdrawal_requests_partner_idx on withdrawal_requests (partner_id, created_at desc);
create index withdrawal_requests_status_idx on withdrawal_requests (status, created_at);
create index withdrawal_requests_reviewer_idx on withdrawal_requests (reviewed_by);

-- incentives and community --------------------------------------------------
create table achievements (
  code text primary key,
  name text not null,
  description text not null,
  icon text not null,
  metric text not null check (metric in ('completed','five_star','on_time_streak','express','referrals','distance_km')),
  threshold int not null check (threshold > 0),
  reward bigint not null default 0 check (reward >= 0),
  sort smallint not null default 0
);
create table partner_achievements (
  partner_id uuid not null references delivery_partners(user_id) on delete cascade,
  achievement_code text not null references achievements(code),
  earned_at timestamptz not null default now(),
  primary key (partner_id, achievement_code)
);
create index partner_achievements_code_idx on partner_achievements (achievement_code);

create table partner_referrals (
  referee_id uuid primary key references delivery_partners(user_id) on delete cascade,
  referrer_id uuid not null references delivery_partners(user_id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','rewarded')),
  created_at timestamptz not null default now(),
  rewarded_at timestamptz,
  check (referrer_id <> referee_id)
);
create index partner_referrals_referrer_idx on partner_referrals (referrer_id);

create table competitions (
  id int generated always as identity primary key,
  title text not null check (char_length(title) between 3 and 100),
  metric text not null check (metric in ('earnings','deliveries')),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  prizes bigint[] not null check (cardinality(prizes) between 1 and 10),
  status text not null default 'active' check (status in ('active','finished','cancelled')),
  created_by uuid references users(id),
  check (ends_at > starts_at)
);
create index competitions_status_idx on competitions (status, ends_at);
create index competitions_creator_idx on competitions (created_by);
create table competition_results (
  competition_id int not null references competitions(id) on delete cascade,
  rank smallint not null,
  partner_id uuid not null references delivery_partners(user_id),
  score bigint not null,
  prize bigint not null,
  primary key (competition_id, rank)
);
create index competition_results_partner_idx on competition_results (partner_id);

create table community_posts (
  id bigint generated always as identity primary key,
  author_id uuid not null references users(id),
  kind text not null default 'post' check (kind in ('post','announcement')),
  body text not null check (char_length(body) between 1 and 2000),
  is_pinned boolean not null default false,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index community_posts_feed_idx on community_posts (is_pinned desc, id desc) where deleted_at is null;
create index community_posts_author_idx on community_posts (author_id);
create table post_likes (
  post_id bigint not null references community_posts(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  primary key (post_id, user_id)
);
create index post_likes_user_idx on post_likes (user_id);
create table post_comments (
  id bigint generated always as identity primary key,
  post_id bigint not null references community_posts(id) on delete cascade,
  author_id uuid not null references users(id),
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);
create index post_comments_post_idx on post_comments (post_id, id);
create index post_comments_author_idx on post_comments (author_id);

-- operations ----------------------------------------------------------------
create table notifications (
  id bigint generated always as identity primary key,
  user_id uuid not null references users(id) on delete cascade,
  kind text not null,
  title text not null,
  body text not null,
  link text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_idx on notifications (user_id, id desc);
create index notifications_unread_idx on notifications (user_id) where read_at is null;

create table support_tickets (
  id bigint generated always as identity primary key,
  user_id uuid not null references users(id),
  delivery_id uuid references delivery_requests(id),
  kind text not null check (kind in ('question','complaint','dispute','failed_delivery')),
  subject text not null check (char_length(subject) between 3 and 120),
  status text not null default 'open' check (status in ('open','answered','resolved')),
  resolution text,
  resolved_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index support_tickets_user_idx on support_tickets (user_id, id desc);
create index support_tickets_status_idx on support_tickets (status, updated_at desc);
create index support_tickets_delivery_idx on support_tickets (delivery_id);
create index support_tickets_resolver_idx on support_tickets (resolved_by);
create unique index support_one_open_case on support_tickets (delivery_id) where kind in ('dispute','failed_delivery') and status <> 'resolved';
create table ticket_messages (
  id bigint generated always as identity primary key,
  ticket_id bigint not null references support_tickets(id) on delete cascade,
  sender_id uuid not null references users(id),
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index ticket_messages_ticket_idx on ticket_messages (ticket_id, id);
create index ticket_messages_sender_idx on ticket_messages (sender_id);

create table risk_flags (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('repeat_pair','too_fast','code_guessing','frequent_drops')),
  severity text not null check (severity in ('low','medium','high')),
  partner_id uuid not null references delivery_partners(user_id),
  delivery_id uuid references delivery_requests(id),
  details jsonb not null default '{}',
  status text not null default 'open' check (status in ('open','cleared','confirmed')),
  reviewed_by uuid references users(id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  unique nulls not distinct (kind, partner_id, delivery_id)
);
create index risk_flags_status_idx on risk_flags (status, created_at desc);
create index risk_flags_partner_idx on risk_flags (partner_id);
create index risk_flags_delivery_idx on risk_flags (delivery_id);
create index risk_flags_reviewer_idx on risk_flags (reviewed_by);

create table platform_settings (
  key text primary key,
  value jsonb not null,
  updated_by uuid references users(id),
  updated_at timestamptz not null default now()
);
create index platform_settings_updater_idx on platform_settings (updated_by);

create table admin_activity_logs (
  id bigint generated always as identity primary key,
  actor_id uuid references users(id),
  action text not null,
  entity_type text not null,
  entity_id text,
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index admin_activity_logs_created_idx on admin_activity_logs (id desc);
create index admin_activity_logs_actor_idx on admin_activity_logs (actor_id);
create index admin_activity_logs_entity_idx on admin_activity_logs (entity_type, entity_id);
