-- Rules the database enforces regardless of which code path writes to it.

-- 1. Legal delivery status transitions ---------------------------------------
create table delivery_status_transitions (
  from_status delivery_status not null,
  to_status delivery_status not null,
  primary key (from_status, to_status)
);
insert into delivery_status_transitions values
 ('scheduled','open'),('scheduled','cancelled'),
 ('open','assigned'),('open','cancelled'),('open','expired'),
 ('assigned','at_pickup'),('assigned','open'),('assigned','cancelled'),
 ('at_pickup','in_transit'),('at_pickup','open'),('at_pickup','cancelled'),
 ('in_transit','at_dropoff'),('in_transit','failed'),
 ('at_dropoff','delivered'),('at_dropoff','failed'),
 ('delivered','completed'),('delivered','disputed'),
 ('completed','disputed'),
 ('failed','completed'),('failed','refunded'),
 ('disputed','completed'),('disputed','refunded');

create function enforce_delivery_transition() returns trigger language plpgsql set search_path = public as $$
begin
  if new.status is distinct from old.status and not exists (
    select 1 from delivery_status_transitions t where t.from_status = old.status and t.to_status = new.status) then
    raise exception 'illegal delivery transition % -> %', old.status, new.status using errcode = 'check_violation';
  end if;
  if (new.customer_id, new.charge, new.reward, new.commission) is distinct from (old.customer_id, old.charge, old.reward, old.commission) then
    raise exception 'customer and price of a delivery are immutable' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger delivery_transition before update on delivery_requests
  for each row execute function enforce_delivery_transition();

-- 2. Ledger -------------------------------------------------------------------
-- Balances move only when a ledger line is written.
create function apply_wallet_entry() returns trigger language plpgsql set search_path = public as $$
begin
  perform set_config('app.ledger_write', 'on', true);
  update delivery_wallets set balance = balance + new.amount where id = new.wallet_id returning balance into new.balance_after;
  perform set_config('app.ledger_write', 'off', true);
  return new;
end $$;
create trigger wallet_entry_apply before insert on wallet_entries
  for each row execute function apply_wallet_entry();

create function guard_wallet_balance() returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.balance <> 0 then raise exception 'wallets open with a zero balance'; end if;
  elsif new.balance <> old.balance and coalesce(current_setting('app.ledger_write', true),'off') <> 'on' then
    raise exception 'wallet balances change only through ledger entries';
  end if;
  return new;
end $$;
create trigger wallet_balance_guard before insert or update on delivery_wallets
  for each row execute function guard_wallet_balance();

create function assert_transaction_balanced() returns trigger language plpgsql set search_path = public as $$
declare total bigint;
begin
  select coalesce(sum(amount),0) into total from wallet_entries where transaction_id = new.transaction_id;
  if total <> 0 then
    raise exception 'ledger transaction % is unbalanced by %', new.transaction_id, total using errcode = 'check_violation';
  end if;
  return null;
end $$;
create constraint trigger wallet_entries_balanced after insert on wallet_entries
  deferrable initially deferred for each row execute function assert_transaction_balanced();

create function forbid_change() returns trigger language plpgsql set search_path = public as $$
begin
  raise exception '% is append-only', tg_table_name using errcode = 'insufficient_privilege';
end $$;
create trigger wallet_entries_immutable before update or delete on wallet_entries for each row execute function forbid_change();
create trigger wallet_transactions_immutable before update or delete on wallet_transactions for each row execute function forbid_change();
create trigger admin_logs_immutable before update or delete on admin_activity_logs for each row execute function forbid_change();
create trigger wallet_entries_no_truncate before truncate on wallet_entries for each statement execute function forbid_change();
create trigger wallet_transactions_no_truncate before truncate on wallet_transactions for each statement execute function forbid_change();
create trigger admin_logs_no_truncate before truncate on admin_activity_logs for each statement execute function forbid_change();

-- 3. New accounts -------------------------------------------------------------
-- Runs for every sign-up, including ones made directly against Supabase Auth, so
-- the campus e-mail rule cannot be bypassed and a role can never be self-assigned.
create function handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
declare domains jsonb; host text := lower(split_part(new.email,'@',2));
begin
  select value->'allowed_email_domains' into domains from platform_settings where key = 'access';
  if domains is not null and jsonb_array_length(domains) > 0 and not exists (
    select 1 from jsonb_array_elements_text(domains) d where host = lower(d) or host like '%.' || lower(d)) then
    raise exception 'email domain not allowed' using errcode = 'check_violation';
  end if;
  insert into users (id, email, full_name, phone) values (
    new.id, lower(new.email),
    coalesce(nullif(trim(new.raw_user_meta_data->>'full_name'),''), split_part(new.email,'@',1)),
    nullif(new.raw_user_meta_data->>'phone',''));
  insert into customer_profiles (user_id) values (new.id);
  insert into delivery_wallets (kind, owner_id) values ('customer', new.id);
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function handle_new_user();
