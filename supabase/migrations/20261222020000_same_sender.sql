-- When a person sorts out one email from a vendor, the vendor's other waiting emails learn from it.
create or replace function public.fill_email(p_email uuid, p_business text default null, p_guess jsonb default '{}')
returns text language plpgsql security definer set search_path = public as $$
declare g jsonb; r text; m public.inbox_emails;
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
  update public.inbox_emails set business = coalesce(p_business, business), guess = guess || g where id = p_email and status = 'new'
    returning * into m;
  if not found then raise exception 'This email is already dealt with.'; end if;
  r := public.auto_email(p_email);
  -- Other waiting emails from the same vendor now know the business too.
  if r = 'bill' and split_part(m.from_addr, '@', 2) not in ('atomconsulting.in', 'atomeats.com') then
    perform public.auto_email(x.id) from public.inbox_emails x where x.from_addr = m.from_addr and x.status = 'new' and x.id <> p_email;
  end if;
  return r;
end;
$$;
