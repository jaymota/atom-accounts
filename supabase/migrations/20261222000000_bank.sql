-- Phase 2: the bank statement leads. Bills are made from emails by themselves, bank lines are
-- sorted by remembered rules, and payments are matched to bills by themselves. People only see
-- what the system couldn't do on its own (the "Problems" list).

-- Which bank account belongs to which business (last 4 digits only), and from which date
-- unsorted bank lines count as problems. Older lines are kept as history.
alter table public.business_info add column account_last4 text check (account_last4 ~ '^\d{4}$');
alter table public.business_info add column track_from date not null default date '2026-12-01';

-- Why an email still needs a person (empty = nothing to do).
alter table public.inbox_emails add column problem text;
-- A reply said the bill was paid. The bank statement confirms it later.
alter table public.entries add column paid_said_at timestamptz;
alter table public.entries add column paid_note text;

create table public.bank_uploads (
  id uuid primary key default gen_random_uuid(),
  business text not null check (business in ('eats', 'consultancy')),
  file_name text not null,
  from_date date not null,
  to_date date not null,
  opening numeric(14, 2) not null,
  closing numeric(14, 2) not null,
  lines_in_file int not null,
  lines_added int not null default 0,
  uploaded_by uuid references public.people (id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.bank_rules (
  id uuid primary key default gen_random_uuid(),
  business text check (business in ('eats', 'consultancy')),   -- empty = both
  match text not null check (length(match) between 3 and 80 and match = lower(match)),
  direction text not null default 'any' check (direction in ('in', 'out', 'any')),
  max_amount numeric(14, 2),
  category text not null,
  party text,
  created_by uuid references public.people (id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index bank_rules_one on public.bank_rules (coalesce(business, ''), match, direction);

create table public.bank_lines (
  id uuid primary key default gen_random_uuid(),
  business text not null check (business in ('eats', 'consultancy')),
  txn_date date not null,
  pos int not null,                    -- order within the day, as in the statement
  narration text not null,
  ref_no text not null default '',
  amount_out numeric(14, 2) not null default 0 check (amount_out >= 0),
  amount_in numeric(14, 2) not null default 0 check (amount_in >= 0),
  balance numeric(14, 2) not null,
  upload_id uuid references public.bank_uploads (id) on delete set null,
  -- What the line is. Empty = not sorted yet.
  category text check (category in ('customer', 'vendor', 'expense', 'payout', 'rent', 'salary', 'tax', 'own_transfer',
    'refund', 'loan', 'bank_charges', 'cash', 'shop_sales', 'owner', 'other')),
  party text,
  sorted_how text check (sorted_how in ('rule', 'match', 'person')),
  rule_id uuid references public.bank_rules (id) on delete set null,
  bill_id uuid references public.entries (id) on delete restrict,
  suggest_bill uuid references public.entries (id) on delete set null,
  note text,
  sorted_by uuid references public.people (id) on delete set null,
  sorted_at timestamptz,
  check ((amount_out > 0) <> (amount_in > 0))
);
-- The running balance makes two identical payments on the same day different, so both are kept,
-- while the same line uploaded twice is not.
create unique index bank_lines_once on public.bank_lines (business, txn_date, ref_no, amount_out, amount_in, balance);
create index on public.bank_lines (business, txn_date desc, pos desc);
create index on public.bank_lines (business, amount_out) where category is null;
create unique index bank_lines_one_bill on public.bank_lines (bill_id) where bill_id is not null;

alter table public.bank_uploads enable row level security;
alter table public.bank_rules enable row level security;
alter table public.bank_lines enable row level security;
create policy bank_uploads_read on public.bank_uploads for select to authenticated using (public.can_money());
create policy bank_rules_read on public.bank_rules for select to authenticated using (public.can_money());
create policy bank_lines_read on public.bank_lines for select to authenticated using (public.can_money());
grant select on public.bank_uploads, public.bank_rules, public.bank_lines to authenticated;
grant all on public.bank_uploads, public.bank_rules, public.bank_lines to service_role;
revoke all on public.bank_uploads, public.bank_rules, public.bank_lines from anon;
revoke insert, update, delete, truncate on public.bank_uploads, public.bank_rules, public.bank_lines from authenticated;

-- Starting rules that hold for any business. Business-specific ones are added from a private file
-- or by a person ("remember this").
insert into public.bank_rules (match, direction, category, party) values
  ('razorpay', 'in', 'payout', 'Razorpay'),
  ('bundl technologies', 'in', 'payout', 'Swiggy'),
  ('swiggy', 'in', 'payout', 'Swiggy'),
  ('zomato', 'in', 'payout', 'Zomato'),
  ('amazon seller', 'in', 'payout', 'Amazon'),
  ('cash deposit', 'in', 'cash', 'Cash deposit'),
  ('facebook', 'out', 'expense', 'Meta ads'),
  ('google india digital', 'out', 'expense', 'Google ads'),
  ('amazon marketing servi', 'out', 'expense', 'Amazon ads'),
  ('upi-porter', 'out', 'expense', 'Porter deliveries'),
  ('cbdt', 'out', 'tax', 'TDS'),
  ('gst bank reference', 'out', 'tax', 'GST'),
  ('atw-', 'out', 'cash', 'Cash withdrawal'),
  ('nwd-', 'out', 'cash', 'Cash withdrawal'),
  ('markup+st', 'out', 'bank_charges', 'Card markup'),
  ('chrg', 'out', 'bank_charges', 'Bank charges'),
  ('makemytrip', 'out', 'expense', 'Travel'),
  ('make my trip', 'out', 'expense', 'Travel');
-- Atom Eats gets hundreds of small UPI payments from customers.
insert into public.bank_rules (business, match, direction, max_amount, category, party) values
  ('eats', 'upi-', 'in', 5000, 'shop_sales', 'Small UPI receipts from customers');

-- Words that don't tell vendors apart.
create or replace function public.name_words(p text)
returns text[] language sql immutable set search_path = public as $$
  select coalesce(array_agg(w), '{}') from regexp_split_to_table(lower(coalesce(p, '')), '[^a-z0-9]+') w
  where length(w) >= 4 and w not in ('private', 'limited', 'india', 'enterprises', 'enterprise', 'traders', 'trading', 'foods',
    'food', 'company', 'industries', 'services', 'service', 'solutions', 'products', 'corporation', 'agency', 'agencies',
    'associates', 'international', 'mumbai', 'atom', 'eats', 'consultancy', 'payment', 'invoice', 'bank', 'neft', 'imps', 'rtgs');
$$;

-- Does a word of the vendor's name appear in the bank line? ("Pelagic Food Ingredient" ~ "PELLAGIC FOOD INGREDIENTS")
create or replace function public.name_hit(p_party text, p_narration text)
returns boolean language sql immutable set search_path = public as $$
  select exists (select 1 from unnest(public.name_words(p_party)) w
    where position(w in lower(p_narration)) > 0 or position(left(w, 5) in lower(p_narration)) > 0 and length(w) >= 6);
$$;

-- A bill's state, in one place: 'bank' (payment seen in the bank), 'said' (an email said paid),
-- 'cancelled' or 'open'.
create or replace function public.bill_state(e public.entries)
returns text language sql stable set search_path = public as $$
  select case when e.cancelled_at is not null then 'cancelled'
    when exists (select 1 from public.bank_lines l where l.bill_id = e.id) then 'bank'
    when e.paid_said_at is not null then 'said' else 'open' end;
$$;

-- Sorts the business's unsorted bank lines: first by matching a payment to exactly one open bill
-- with the same amount and a matching name, then by remembered rules. Lines with one same-amount
-- bill but no name match get a suggestion for a person to confirm. Returns how many were sorted.
create or replace function public.sort_bank(p_business text)
returns int language plpgsql security definer set search_path = public as $$
declare
  l public.bank_lines;
  r public.bank_rules;
  hits uuid[];
  maybe uuid[];
  n int := 0;
begin
  for l in select * from public.bank_lines where business = p_business and category is null order by txn_date, pos loop
    if l.amount_out > 0 then
      select array_agg(e.id) filter (where public.name_hit(e.party, l.narration)), array_agg(e.id)
        into hits, maybe
      from public.entries e
      where e.business = p_business and e.kind = 'bill' and e.cancelled_at is null
        and abs(e.amount - l.amount_out) <= 1
        and coalesce(e.bill_date, (select (x.received_at at time zone 'Asia/Kolkata')::date from public.inbox_emails x where x.id = e.email_id),
          e.created_at::date) between l.txn_date - 120 and l.txn_date + 5
        and not exists (select 1 from public.bank_lines x where x.bill_id = e.id);
      if cardinality(hits) = 1 then
        update public.bank_lines set category = 'vendor', party = (select party from public.entries where id = hits[1]),
          bill_id = hits[1], suggest_bill = null, sorted_how = 'match', sorted_at = now() where id = l.id;
        n := n + 1;
        continue;
      end if;
      update public.bank_lines set suggest_bill = case when cardinality(maybe) = 1 then maybe[1] end where id = l.id;
    end if;
    select * into r from public.bank_rules b
    where (b.business is null or b.business = p_business)
      and position(b.match in lower(l.narration)) > 0
      and (b.direction = 'any' or (b.direction = 'in') = (l.amount_in > 0))
      and (b.max_amount is null or greatest(l.amount_in, l.amount_out) <= b.max_amount)
    order by length(b.match) desc, (b.business is not null) desc limit 1;
    if found then
      update public.bank_lines set category = r.category, party = r.party, rule_id = r.id, sorted_how = 'rule',
        sorted_at = now(), suggest_bill = null where id = l.id;
      n := n + 1;
    end if;
  end loop;
  return n;
end;
$$;

-- An email's money details, made into a bill without a person when everything is clear. When not,
-- the email keeps a "problem" saying why. Replies in a conversation that already has a bill are
-- filed with it; "paid" replies mark the bill as paid, to be confirmed by the bank.
create or replace function public.auto_email(p_email uuid)
returns text language plpgsql security definer set search_path = public as $$
declare
  m public.inbox_emails;
  bill uuid;
  amt numeric;
  vendor text;
  v uuid;
begin
  select * into m from public.inbox_emails where id = p_email for update;
  if not found or m.status <> 'new' then return 'skip'; end if;
  select e.id into bill from public.entries e join public.inbox_emails x on x.id = e.email_id
  where m.thread_id is not null and x.thread_id = m.thread_id and e.kind = 'bill' and e.cancelled_at is null
  order by e.created_at limit 1;

  if bill is not null and m.bank_change then
    update public.inbox_emails set problem = 'Bank details may have changed. Call the vendor on a number you already have before paying.' where id = p_email;
    return 'problem';
  end if;
  if bill is not null then
    if m.kind = 'paid' then update public.entries set paid_said_at = coalesce(paid_said_at, m.received_at) where id = bill; end if;
    update public.inbox_emails set status = 'done', problem = null, handled_at = now() where id = p_email;
    return 'filed';
  end if;
  -- The bank statement is the record of money in and of payments made, so these need no one.
  if m.kind in ('money_in', 'paid', 'other') then
    update public.inbox_emails set status = 'done', problem = null, handled_at = now() where id = p_email;
    return 'filed';
  end if;
  if m.kind = 'expense' then return 'later'; end if;   -- expense claims arrive in Phase 3

  amt := nullif(m.guess ->> 'amount', '')::numeric;
  vendor := nullif(trim(m.guess ->> 'vendor'), '');
  update public.inbox_emails set problem = case
      when m.bank_change then 'Bank details may have changed. Call the vendor on a number you already have before paying.'
      when m.business is null then 'Which business is this for?'
      when vendor is null and amt is null then 'Couldn’t read the vendor or amount.'
      when vendor is null then 'Couldn’t read the vendor.'
      when amt is null or amt <= 0 then 'Couldn’t read the amount.'
      when exists (select 1 from public.entries e where e.kind = 'bill' and e.cancelled_at is null
        and public.plain(e.party) = public.plain(vendor)
        and (public.plain(e.bill_no) = public.plain(m.guess ->> 'bill_no') or (abs(e.amount - amt) < 1 and e.created_at > m.received_at - interval '30 days')))
        then 'Looks like a bill we already have.'
    end where id = p_email returning problem into vendor;
  if vendor is not null then return 'problem'; end if;

  vendor := trim(m.guess ->> 'vendor');
  insert into public.entries (email_id, business, kind, party, amount, bill_no, bill_date, due_date, note)
  values (p_email, m.business, 'bill', left(vendor, 200), round(amt, 2), nullif(trim(m.guess ->> 'bill_no'), ''),
    case when m.guess ->> 'bill_date' ~ '^\d{4}-\d{2}-\d{2}$' then (m.guess ->> 'bill_date')::date end,
    coalesce(case when m.guess ->> 'due_date' ~ '^\d{4}-\d{2}-\d{2}$' then (m.guess ->> 'due_date')::date end,
      (m.received_at at time zone 'Asia/Kolkata')::date),
    'Made from the email by itself')
  returning id into v;
  update public.inbox_emails set status = 'done', problem = null, handled_at = now() where id = p_email;
  -- A "paid" reply that came before the bill could be made.
  update public.entries set paid_said_at = (select min(x.received_at) from public.inbox_emails x
    where m.thread_id is not null and x.thread_id = m.thread_id and x.kind = 'paid' and x.received_at >= m.received_at)
  where id = v;
  -- File the rest of the conversation with it.
  perform public.auto_email(x.id) from public.inbox_emails x
    where m.thread_id is not null and x.thread_id = m.thread_id and x.id <> p_email and x.status = 'new';
  insert into public.activity (person_id, kind, summary, entity_type, entity_id)
  values (null, 'entry_added', 'Bill made from an email: ' || vendor || ', ₹' || round(amt, 2), 'entry', v::text);
  return 'bill';
end;
$$;

-- A new bill, however it was made, may already have its payment in the bank.
create or replace function public.bill_added()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.sort_bank(new.business);
  return null;
end;
$$;
create trigger entries_bill_added after insert on public.entries for each row when (new.kind = 'bill') execute function public.bill_added();

-- A person (or the browser, after reading a PDF) fills in what the email didn't say, then the
-- system tries again.
create or replace function public.fill_email(p_email uuid, p_business text default null, p_guess jsonb default '{}')
returns text language plpgsql security definer set search_path = public as $$
declare g jsonb;
begin
  if not public.can_money() then raise exception 'This login can’t do that.'; end if;
  if p_business is not null and p_business not in ('eats', 'consultancy') then raise exception 'Please choose the business.'; end if;
  -- Only keys we know, and only plain values.
  select coalesce(jsonb_object_agg(key, value), '{}') into g from jsonb_each(coalesce(p_guess, '{}'))
  where key in ('vendor', 'amount', 'bill_no', 'bill_date', 'due_date') and jsonb_typeof(value) in ('string', 'number')
    and length(value #>> '{}') between 1 and 200;
  if g ? 'amount' and (g ->> 'amount') !~ '^\d{1,12}(\.\d{1,2})?$' then raise exception 'Please check the amount.'; end if;
  if g ? 'bill_date' and (g ->> 'bill_date') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Please check the date.'; end if;
  if g ? 'due_date' and (g ->> 'due_date') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Please check the due date.'; end if;
  update public.inbox_emails set business = coalesce(p_business, business), guess = guess || g where id = p_email and status = 'new';
  if not found then raise exception 'This email is already dealt with.'; end if;
  return public.auto_email(p_email);
end;
$$;

-- The browser reads the bank file, checks it adds up and sends the lines here.
create or replace function public.add_bank_statement(p_business text, p_last4 text, p_file text, p_from date, p_to date,
  p_opening numeric, p_closing numeric, p_lines jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  acct text;
  u uuid;
  added int;
  sorted int;
  prev public.bank_lines;
begin
  if not public.can_money() then raise exception 'This login can’t do that.'; end if;
  select account_last4 into acct from public.business_info where business = p_business;
  if acct is null then raise exception 'The bank account for this business isn’t set up yet.'; end if;
  if p_last4 is distinct from acct then
    raise exception 'This statement is for account ending %, not the % account.', coalesce(p_last4, '?'),
      (select name from public.business_info where business = p_business);
  end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'No bank lines found in the file.'; end if;
  insert into public.bank_uploads (business, file_name, from_date, to_date, opening, closing, lines_in_file, uploaded_by)
  values (p_business, left(p_file, 200), p_from, p_to, p_opening, p_closing, jsonb_array_length(p_lines), auth.uid()) returning id into u;
  with ins as (
    insert into public.bank_lines (business, txn_date, pos, narration, ref_no, amount_out, amount_in, balance, upload_id)
    select p_business, (x ->> 'date')::date, (x ->> 'pos')::int, left(x ->> 'narration', 500), left(coalesce(x ->> 'ref', ''), 60),
      coalesce((x ->> 'out')::numeric, 0), coalesce((x ->> 'in')::numeric, 0), (x ->> 'balance')::numeric, u
    from jsonb_array_elements(p_lines) x
    on conflict do nothing returning 1)
  select count(*) into added from ins;
  update public.bank_uploads set lines_added = added where id = u;
  sorted := public.sort_bank(p_business);
  -- Does this statement follow on from what we already had? Look at the line just before it.
  select * into prev from public.bank_lines where business = p_business and txn_date < p_from order by txn_date desc, pos desc limit 1;
  perform public.log_it('bank_upload', coalesce(public.my_name(), 'Someone') || ' uploaded the ' ||
    (select name from public.business_info where business = p_business) || ' bank statement ' ||
    to_char(p_from, 'DD Mon') || ' – ' || to_char(p_to, 'DD Mon YYYY') || ': ' || added || ' new lines', 'bank_upload', u::text);
  return jsonb_build_object('added', added, 'skipped', jsonb_array_length(p_lines) - added, 'sorted', sorted,
    'gap', prev.id is not null and prev.balance <> p_opening, 'gap_after', prev.txn_date);
end;
$$;

-- A person says what bank lines are. "Remember" saves a rule so the same name is sorted by itself next time.
create or replace function public.sort_lines(p_lines uuid[], p_category text, p_party text, p_remember text default null)
returns int language plpgsql security definer set search_path = public as $$
declare
  n int;
  b text;
  dir text;
begin
  if not public.can_money() then raise exception 'This login can’t do that.'; end if;
  if p_category is null or p_category not in ('customer', 'vendor', 'expense', 'payout', 'rent', 'salary', 'tax', 'own_transfer',
    'refund', 'loan', 'bank_charges', 'cash', 'shop_sales', 'owner', 'other') then raise exception 'Please choose what it is.'; end if;
  if length(trim(coalesce(p_party, ''))) < 2 then raise exception 'Please enter a name.'; end if;
  update public.bank_lines set category = p_category, party = trim(p_party), sorted_how = 'person', sorted_by = auth.uid(),
    sorted_at = now(), suggest_bill = null, rule_id = null
  where id = any(p_lines) and bill_id is null;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'Those lines were not found.'; end if;
  if nullif(trim(p_remember), '') is not null then
    if length(trim(p_remember)) < 3 then raise exception 'The words to remember are too short.'; end if;
    select min(business), case when bool_and(amount_in > 0) then 'in' when bool_and(amount_out > 0) then 'out' else 'any' end
      into b, dir from public.bank_lines where id = any(p_lines);
    insert into public.bank_rules (business, match, direction, category, party, created_by)
    values (b, lower(trim(p_remember)), dir, p_category, trim(p_party), auth.uid())
    on conflict (coalesce(business, ''), match, direction) do update set category = excluded.category, party = excluded.party;
    perform public.sort_bank(b);
  end if;
  perform public.log_it('bank_sorted', coalesce(public.my_name(), 'Someone') || ' marked ' || n || ' bank line(s) as ' ||
    p_category || ': ' || trim(p_party) || case when nullif(trim(p_remember), '') is not null then ' (remembered)' else '' end,
    'bank_line', p_lines[1]::text);
  return n;
end;
$$;

-- Confirm (or turn down) that a payment paid a bill.
create or replace function public.link_bill(p_line uuid, p_bill uuid)
returns void language plpgsql security definer set search_path = public as $$
declare l public.bank_lines; e public.entries;
begin
  if not public.can_money() then raise exception 'This login can’t do that.'; end if;
  select * into l from public.bank_lines where id = p_line for update;
  if not found or l.amount_out = 0 then raise exception 'That payment was not found.'; end if;
  if p_bill is null then
    update public.bank_lines set suggest_bill = null where id = p_line;
    return;
  end if;
  select * into e from public.entries where id = p_bill and kind = 'bill' and cancelled_at is null;
  if not found then raise exception 'That bill was not found.'; end if;
  if e.business <> l.business then raise exception 'That bill belongs to the other business.'; end if;
  if exists (select 1 from public.bank_lines where bill_id = p_bill and id <> p_line) then raise exception 'That bill is already matched to another payment.'; end if;
  update public.bank_lines set bill_id = p_bill, category = 'vendor', party = e.party, suggest_bill = null, sorted_how = 'person',
    sorted_by = auth.uid(), sorted_at = now() where id = p_line;
  perform public.log_it('bill_matched', coalesce(public.my_name(), 'Someone') || ' matched a payment of ₹' || l.amount_out ||
    ' to the bill from ' || e.party, 'entry', p_bill::text);
end;
$$;

-- Paid another way (cash, another account): no bank line will come.
create or replace function public.bill_paid_elsewhere(p_bill uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare e public.entries;
begin
  if not public.can_money() then raise exception 'This login can’t do that.'; end if;
  if length(trim(coalesce(p_note, ''))) < 3 then raise exception 'Please say how it was paid.'; end if;
  update public.entries set paid_said_at = coalesce(paid_said_at, now()), paid_note = trim(p_note)
  where id = p_bill and kind = 'bill' and cancelled_at is null returning * into e;
  if not found then raise exception 'That bill was not found.'; end if;
  perform public.log_it('bill_paid', coalesce(public.my_name(), 'Someone') || ' marked the bill from ' || e.party || ', ₹' || e.amount ||
    ' as paid: ' || trim(p_note), 'entry', p_bill::text);
end;
$$;

create or replace function public.delete_rule(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.bank_rules;
begin
  if not public.can_money() then raise exception 'This login can’t do that.'; end if;
  delete from public.bank_rules where id = p_id returning * into r;
  if not found then raise exception 'Rule not found.'; end if;
  perform public.log_it('rule_deleted', coalesce(public.my_name(), 'Someone') || ' deleted the rule “' || r.match || '” → ' || coalesce(r.party, r.category), 'rule', p_id::text);
end;
$$;

-- Bills to pay, with their state, for the To pay screen and Home.
create or replace view public.bills with (security_invoker = true) as
  select e.*, public.bill_state(e) as state,
    (select l.txn_date from public.bank_lines l where l.bill_id = e.id) as paid_on
  from public.entries e where e.kind = 'bill';
grant select on public.bills to authenticated;
revoke all on public.bills from anon;

-- The latest balance of each business, with its date.
create or replace function public.bank_balances()
returns table (business text, balance numeric, as_of date)
language sql stable security definer set search_path = public as $$
  select distinct on (business) business, balance, txn_date from public.bank_lines
  where public.can_money() order by business, txn_date desc, pos desc;
$$;

-- Fewer things for people: re-run the rules on emails already in.
select public.auto_email(id) from public.inbox_emails where status = 'new' order by received_at;

revoke all on function public.bill_added(), public.name_words(text), public.name_hit(text, text), public.bill_state(public.entries),
  public.sort_bank(text), public.auto_email(uuid) from public, anon, authenticated;
grant execute on function public.bill_state(public.entries) to authenticated;
grant execute on function public.sort_bank(text), public.auto_email(uuid) to service_role;
revoke all on function public.fill_email(uuid, text, jsonb), public.add_bank_statement(text, text, text, date, date, numeric, numeric, jsonb),
  public.sort_lines(uuid[], text, text, text), public.link_bill(uuid, uuid), public.bill_paid_elsewhere(uuid, text),
  public.delete_rule(uuid), public.bank_balances() from public, anon;
grant execute on function public.fill_email(uuid, text, jsonb), public.add_bank_statement(text, text, text, date, date, numeric, numeric, jsonb),
  public.sort_lines(uuid[], text, text, text), public.link_bill(uuid, uuid), public.bill_paid_elsewhere(uuid, text),
  public.delete_rule(uuid), public.bank_balances() to authenticated;
