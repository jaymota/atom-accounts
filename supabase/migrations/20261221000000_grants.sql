-- New Supabase projects (late 2025 on) no longer give the API roles access to new tables by default.
-- This puts back the usual defaults, then repeats every table restriction from the earlier files,
-- so the result is the same as on an older project (and as in tests/database.test.ts).
-- Row-level security still decides which rows each login can see.
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to anon, authenticated, service_role;
grant all on all sequences in schema public to anon, authenticated, service_role;
grant execute on all functions in schema public to service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to service_role;

-- The restrictions from the earlier files, repeated:
revoke all on public.people, public.pin_security, public.ip_limits, public.auth_codes,
  public.rate_hits, public.login_events, public.activity from anon;
revoke insert, update, delete, truncate on public.people, public.activity, public.login_events from authenticated;
revoke all on public.pin_security, public.ip_limits, public.auth_codes, public.rate_hits from authenticated;
revoke all on public.heartbeat from anon, authenticated;
revoke all on public.business_info, public.inbox_status, public.inbox_emails, public.entries from anon;
revoke insert, update, delete, truncate on public.business_info, public.inbox_status, public.inbox_emails, public.entries from authenticated;
