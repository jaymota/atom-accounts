-- Fewer emails for people: replies stay with the first email of their conversation, a vendor
-- writing to us directly is the vendor, and a vendor's business is remembered from before.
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
  -- A later email in a conversation that started with a request or bill: it belongs with that one.
  if exists (select 1 from public.inbox_emails x where m.thread_id is not null and x.thread_id = m.thread_id and x.id <> m.id
      and x.received_at < m.received_at and x.kind in ('request', 'bill') and x.status <> 'ignored') then
    update public.inbox_emails set status = 'done', problem = null, handled_at = now() where id = p_email;
    return 'filed';
  end if;
  -- The bank statement is the record of money in and of payments made, so these need no one.
  if m.kind in ('money_in', 'paid', 'other') then
    update public.inbox_emails set status = 'done', problem = null, handled_at = now() where id = p_email;
    return 'filed';
  end if;
  if m.kind = 'expense' then return 'later'; end if;   -- expense claims arrive in Phase 3

  -- A vendor writing to us directly: the sender is the vendor.
  if nullif(trim(m.guess ->> 'vendor'), '') is null and split_part(m.from_addr, '@', 2) not in ('atomconsulting.in', 'atomeats.com')
      and length(trim(coalesce(m.from_name, ''))) >= 3 then
    m.guess := m.guess || jsonb_build_object('vendor', trim(m.from_name));
    update public.inbox_emails set guess = m.guess where id = p_email;
  end if;
  -- Which business: the one this vendor (or this sender) always had before.
  if m.business is null then
    select min(e.business) into m.business from public.entries e
    where e.cancelled_at is null and public.plain(e.party) = public.plain(m.guess ->> 'vendor') having count(distinct e.business) = 1;
    if m.business is null and split_part(m.from_addr, '@', 2) not in ('atomconsulting.in', 'atomeats.com') then
      select min(x.business) into m.business from public.inbox_emails x
      where x.from_addr = m.from_addr and x.business is not null having count(distinct x.business) = 1;
    end if;
    if m.business is not null then update public.inbox_emails set business = m.business where id = p_email; end if;
  end if;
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

select public.auto_email(id) from public.inbox_emails where status = 'new' order by received_at;
