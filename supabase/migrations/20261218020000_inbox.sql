-- Phase 1: emails from the accounts@ mailbox, and what a person decided each one means.
-- A small Google Apps Script inside that mailbox sends new emails to the "inbox" Edge Function.
-- Nothing here can read the mailbox itself.

-- Our own GST numbers, used to tell which business a bill is for. Filled in from a private file.
create table public.business_info (
  business text primary key check (business in ('eats', 'consultancy')),
  name text not null,
  gstin text
);
insert into public.business_info (business, name) values ('eats', 'Atom Eats'), ('consultancy', 'Atom Consultancy');

create table public.inbox_status (
  id int primary key default 1 check (id = 1),
  last_check_at timestamptz,
  last_found int not null default 0
);
insert into public.inbox_status (id) values (1);

create table public.inbox_emails (
  id uuid primary key default gen_random_uuid(),
  gmail_id text not null unique,       -- the same email is never taken twice
  thread_id text,
  from_addr text not null,
  from_name text,
  subject text not null default '',
  received_at timestamptz not null,
  body_text text,                      -- account numbers already hidden; empty when not about money
  files jsonb not null default '[]',   -- [{path, name, mime, size, problem}] in the private "inbox-files" store
  -- The system's guess. A person always checks it.
  kind text not null check (kind in ('request', 'bill', 'paid', 'expense', 'money_in', 'other')),
  business text check (business in ('eats', 'consultancy')),   -- empty = not sure
  guess jsonb not null default '{}',   -- {vendor, amount, bill_no, project}
  bank_change boolean not null default false,
  status text not null default 'new' check (status in ('new', 'done', 'ignored')),
  handled_by uuid references public.people (id) on delete set null,
  handled_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.inbox_emails (status, received_at desc);
create index on public.inbox_emails (thread_id);

-- What a person confirmed. One email can hold several bills. Later phases build on these rows.
create table public.entries (
  id uuid primary key default gen_random_uuid(),
  email_id uuid references public.inbox_emails (id) on delete restrict,
  business text not null check (business in ('eats', 'consultancy')),
  kind text not null check (kind in ('bill', 'paid', 'expense', 'money_in')),
  party text not null check (length(trim(party)) between 2 and 200),
  bill_no text,
  bill_date date,
  due_date date,
  amount numeric(14, 2) not null check (amount > 0),
  note text,
  pays uuid references public.entries (id) on delete restrict,   -- a payment can point at its bill
  cancelled_at timestamptz,
  cancel_reason text,
  created_by uuid references public.people (id) on delete set null,
  created_at timestamptz not null default now()
);
create index on public.entries (email_id);
create index on public.entries (business, created_at desc);
create index on public.entries (lower(trim(party)));

alter table public.business_info enable row level security;
alter table public.inbox_status enable row level security;
alter table public.inbox_emails enable row level security;
alter table public.entries enable row level security;
create policy business_info_read on public.business_info for select to authenticated using (public.can_money());
create policy inbox_status_read on public.inbox_status for select to authenticated using (public.can_money());
create policy inbox_emails_read on public.inbox_emails for select to authenticated using (public.can_money());
create policy entries_read on public.entries for select to authenticated using (public.can_money());
revoke all on public.business_info, public.inbox_status, public.inbox_emails, public.entries from anon;
revoke insert, update, delete, truncate on public.business_info, public.inbox_status, public.inbox_emails, public.entries from authenticated;

-- Private file store. Files open only through short-lived links, for logins that may see money.
insert into storage.buckets (id, name, public, file_size_limit) values ('inbox-files', 'inbox-files', false, 10485760);
create policy inbox_files_read on storage.objects for select to authenticated
  using (bucket_id = 'inbox-files' and public.can_money());

create or replace function public.my_name()
returns text language sql stable security definer set search_path = public as $$
  select name from public.people where id = auth.uid();
$$;

create or replace function public.log_it(p_kind text, p_summary text, p_type text, p_id text, p_detail jsonb default '{}')
returns void language sql security definer set search_path = public as $$
  insert into public.activity (person_id, kind, summary, entity_type, entity_id, detail)
  values (auth.uid(), p_kind, p_summary, p_type, p_id, p_detail);
$$;

-- Bill numbers are compared without spaces, dashes or capitals: "INV-001" = "inv 001".
create or replace function public.plain(p text)
returns text language sql immutable set search_path = public as $$
  select nullif(regexp_replace(lower(coalesce(p, '')), '[^a-z0-9]', '', 'g'), '');
$$;

-- Same party + bill number, or same party + amount within 30 days.
create or replace function public.possible_duplicates(p_kind text, p_party text, p_bill_no text, p_amount numeric, p_not uuid default null)
returns table (id uuid, party text, bill_no text, amount numeric, business text, created_at timestamptz, why text)
language sql stable security definer set search_path = public as $$
  select e.id, e.party, e.bill_no, e.amount, e.business, e.created_at,
    case when public.plain(e.bill_no) = public.plain(p_bill_no) then 'same bill number' else 'same amount' end
  from public.entries e
  where public.can_money() and e.cancelled_at is null and e.kind = p_kind and e.id is distinct from p_not
    and public.plain(e.party) = public.plain(p_party)
    and (public.plain(e.bill_no) = public.plain(p_bill_no)
      or (e.amount = p_amount and e.created_at > now() - interval '30 days'))
  order by e.created_at desc limit 5;
$$;

create or replace function public.save_entry(p_email uuid, p_business text, p_kind text, p_party text, p_amount numeric,
  p_bill_no text default null, p_bill_date date default null, p_due_date date default null, p_note text default null,
  p_pays uuid default null, p_duplicate_ok boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v uuid;
  b public.entries;
begin
  if not public.can_money() then raise exception 'This login can’t do that.'; end if;
  if p_business is null or p_business not in ('eats', 'consultancy') then raise exception 'Please choose the business.'; end if;
  if p_kind is null or p_kind not in ('bill', 'paid', 'expense', 'money_in') then raise exception 'Please choose what this is.'; end if;
  if length(trim(coalesce(p_party, ''))) < 2 then raise exception 'Please enter the name.'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Please enter the amount.'; end if;
  if p_pays is not null then
    select * into b from public.entries where id = p_pays;
    if not found or b.kind <> 'bill' or b.cancelled_at is not null then raise exception 'That bill was not found.'; end if;
    if b.business <> p_business then raise exception 'That bill belongs to the other business.'; end if;
  end if;
  -- One at a time per party, so two quick clicks can't both pass the duplicate check.
  perform pg_advisory_xact_lock(hashtext(coalesce(public.plain(p_party), '')));
  if not p_duplicate_ok and exists (select 1 from public.possible_duplicates(p_kind, p_party, p_bill_no, p_amount)) then
    raise exception 'DUPLICATE';
  end if;
  insert into public.entries (email_id, business, kind, party, amount, bill_no, bill_date, due_date, note, pays, created_by)
  values (p_email, p_business, p_kind, trim(p_party), round(p_amount, 2), nullif(trim(p_bill_no), ''), p_bill_date, p_due_date,
    nullif(trim(p_note), ''), p_pays, auth.uid())
  returning id into v;
  perform public.log_it('entry_added', public.my_name() || ' added a ' ||
    case p_kind when 'bill' then 'bill' when 'paid' then 'payment made' when 'expense' then 'expense' else 'payment received' end ||
    ': ' || trim(p_party) || ', ₹' || round(p_amount, 2) || case when p_duplicate_ok then ' (confirmed it is not a duplicate)' else '' end, 'entry', v::text);
  return v;
end;
$$;

create or replace function public.cancel_entry(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare e public.entries;
begin
  if not public.can_money() then raise exception 'This login can’t do that.'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Please give a reason.'; end if;
  select * into e from public.entries where id = p_id and cancelled_at is null for update;
  if not found then raise exception 'Not found, or already cancelled.'; end if;
  if exists (select 1 from public.entries where pays = p_id and cancelled_at is null) then
    raise exception 'A payment points at this bill. Cancel the payment first.';
  end if;
  update public.entries set cancelled_at = now(), cancel_reason = trim(p_reason) where id = p_id;
  perform public.log_it('entry_cancelled', public.my_name() || ' cancelled ' || e.party || ', ₹' || e.amount || ': ' || trim(p_reason), 'entry', p_id::text, to_jsonb(e));
end;
$$;

-- Move an email between To check, Done and Ignored.
create or replace function public.set_email_status(p_email uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
declare e public.inbox_emails;
begin
  if not public.can_money() then raise exception 'This login can’t do that.'; end if;
  if p_status is null or p_status not in ('new', 'done', 'ignored') then raise exception 'Unknown step.'; end if;
  select * into e from public.inbox_emails where id = p_email for update;
  if not found then raise exception 'Email not found.'; end if;
  if e.status = p_status then return; end if;
  if p_status = 'ignored' and exists (select 1 from public.entries where email_id = p_email and cancelled_at is null) then
    raise exception 'This email already has entries. Cancel them first.';
  end if;
  update public.inbox_emails set status = p_status, handled_by = auth.uid(), handled_at = now() where id = p_email;
  perform public.log_it('email_' || p_status, public.my_name() || ' marked the email “' || e.subject || '” as ' ||
    case p_status when 'new' then 'to check' else p_status end, 'email', p_email::text);
end;
$$;

revoke all on function public.log_it(text, text, text, text, jsonb), public.my_name() from public, anon, authenticated;
revoke all on function public.plain(text), public.possible_duplicates(text, text, text, numeric, uuid),
  public.save_entry(uuid, text, text, text, numeric, text, date, date, text, uuid, boolean),
  public.cancel_entry(uuid, text), public.set_email_status(uuid, text) from public, anon;
grant execute on function public.possible_duplicates(text, text, text, numeric, uuid),
  public.save_entry(uuid, text, text, text, numeric, text, date, date, text, uuid, boolean),
  public.cancel_entry(uuid, text), public.set_email_status(uuid, text) to authenticated;
