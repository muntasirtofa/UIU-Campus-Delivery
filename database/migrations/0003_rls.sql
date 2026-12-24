-- Row Level Security. The API connects as the table owner and applies its own checks.
-- These policies protect the data if a data API is ever opened to user tokens:
-- users may read their own rows, and nobody may write.

do $$ begin
  if not exists (select from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  execute format('grant authenticated to %I', current_user);
end $$;

do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;
alter default privileges in schema public revoke all on tables from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;

create schema if not exists private;
grant usage on schema private to authenticated;
-- The signed-in account, from the verified token claims a data API puts in this setting.
create function private.uid() returns uuid language sql stable as
$$ select nullif(nullif(current_setting('request.jwt.claims', true),'')::jsonb->>'sub','')::uuid $$;
create function private.is_admin() returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from users where id = (select private.uid()) and role = 'admin' and not is_suspended) $$;
create function private.is_active_partner() returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from delivery_partners p join users u on u.id = p.user_id
   where p.user_id = (select private.uid()) and p.status = 'approved' and not u.is_suspended) $$;
create function private.on_delivery(d uuid) returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from delivery_requests r where r.id = d and (select private.uid()) in (r.customer_id, r.partner_id)) $$;
revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated;

grant usage on schema public to authenticated;
grant select on users, customer_profiles, delivery_partners, delivery_requests, delivery_assignments, delivery_events,
  delivery_tracking, delivery_messages, delivery_ratings, delivery_wallets, wallet_transactions, wallet_entries,
  delivery_earnings, topup_requests, withdrawal_requests, achievements, partner_achievements, partner_referrals,
  competitions, competition_results, community_posts, post_likes, post_comments, notifications, support_tickets,
  ticket_messages, campus_zones, campus_buildings, campus_nodes, campus_edges, delivery_locations,
  risk_flags, admin_activity_logs, platform_settings to authenticated;

-- own rows (admins see all)
create policy read_own on users for select to authenticated using (id = (select private.uid()) or (select private.is_admin()));
create policy read_own on customer_profiles for select to authenticated using (user_id = (select private.uid()) or (select private.is_admin()));
create policy read_own on delivery_partners for select to authenticated using (user_id = (select private.uid()) or (select private.is_admin()));
create policy read_involved on delivery_requests for select to authenticated using ((select private.uid()) in (customer_id, partner_id) or (select private.is_admin()));
create policy read_own on delivery_assignments for select to authenticated using (partner_id = (select private.uid()) or (select private.is_admin()));
create policy read_involved on delivery_events for select to authenticated using (private.on_delivery(delivery_id) or (select private.is_admin()));
create policy read_involved on delivery_tracking for select to authenticated using (private.on_delivery(delivery_id) or (select private.is_admin()));
create policy read_involved on delivery_messages for select to authenticated using (private.on_delivery(delivery_id) or (select private.is_admin()));
create policy read_involved on delivery_ratings for select to authenticated using ((select private.uid()) in (rater_id, ratee_id) or (select private.is_admin()));
create policy read_own on delivery_wallets for select to authenticated using (owner_id = (select private.uid()) or (select private.is_admin()));
create policy read_own on wallet_entries for select to authenticated using (
  exists (select 1 from delivery_wallets w where w.id = wallet_id and w.owner_id = (select private.uid())) or (select private.is_admin()));
create policy read_own on wallet_transactions for select to authenticated using (
  exists (select 1 from wallet_entries e join delivery_wallets w on w.id = e.wallet_id where e.transaction_id = wallet_transactions.id and w.owner_id = (select private.uid()))
  or (select private.is_admin()));
create policy read_own on delivery_earnings for select to authenticated using (partner_id = (select private.uid()) or (select private.is_admin()));
create policy read_own on topup_requests for select to authenticated using (customer_id = (select private.uid()) or (select private.is_admin()));
create policy read_own on withdrawal_requests for select to authenticated using (partner_id = (select private.uid()) or (select private.is_admin()));
create policy read_own on partner_referrals for select to authenticated using ((select private.uid()) in (referrer_id, referee_id) or (select private.is_admin()));
create policy read_own on notifications for select to authenticated using (user_id = (select private.uid()));
create policy read_own on support_tickets for select to authenticated using (user_id = (select private.uid()) or (select private.is_admin()));
create policy read_own on ticket_messages for select to authenticated using (
  exists (select 1 from support_tickets t where t.id = ticket_id and t.user_id = (select private.uid())) or (select private.is_admin()));

-- partner community
create policy read_partners on community_posts for select to authenticated using (deleted_at is null and ((select private.is_active_partner()) or (select private.is_admin())));
create policy read_partners on post_likes for select to authenticated using ((select private.is_active_partner()) or (select private.is_admin()));
create policy read_partners on post_comments for select to authenticated using ((select private.is_active_partner()) or (select private.is_admin()));
create policy read_partners on partner_achievements for select to authenticated using ((select private.is_active_partner()) or (select private.is_admin()));
create policy read_partners on competitions for select to authenticated using ((select private.is_active_partner()) or (select private.is_admin()));
create policy read_partners on competition_results for select to authenticated using ((select private.is_active_partner()) or (select private.is_admin()));

-- reference data
create policy read_all on achievements for select to authenticated using (true);
create policy read_all on campus_zones for select to authenticated using (true);
create policy read_all on campus_buildings for select to authenticated using (true);
create policy read_all on campus_nodes for select to authenticated using (true);
create policy read_all on campus_edges for select to authenticated using (true);
create policy read_all on delivery_locations for select to authenticated using (true);

-- admin only
create policy read_admin on risk_flags for select to authenticated using ((select private.is_admin()));
create policy read_admin on admin_activity_logs for select to authenticated using ((select private.is_admin()));
create policy read_admin on platform_settings for select to authenticated using ((select private.is_admin()));
-- delivery_code_attempts and delivery_status_transitions: no grants and no policies on purpose.
