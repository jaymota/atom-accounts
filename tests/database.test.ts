// Runs the real database files in a small in-memory Postgres and checks who can see and do what.
import { readFileSync, readdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'

const db = new PGlite()
const ID = { admin: '00000000-0000-0000-0000-000000000001', accounts: '00000000-0000-0000-0000-000000000002', team: '00000000-0000-0000-0000-000000000003' }
type Who = keyof typeof ID | 'anon'

/** Runs one statement as a login, the way the website's requests reach the database. */
async function as<T = Record<string, unknown>>(who: Who, sql: string, params: unknown[] = []): Promise<T[]> {
  return db.transaction(async (tx) => {
    const claims = who === 'anon' ? {} : { sub: ID[who], session_id: ID[who] }
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)])
    await tx.exec(`set local role ${who === 'anon' ? 'anon' : 'authenticated'}`)
    return (await tx.query<T>(sql, params)).rows
  })
}

beforeAll(async () => {
  // The parts Supabase provides, including its habit of granting new tables to everyone.
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema storage;
    grant usage on schema public, auth, storage to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;
    create table auth.users (id uuid primary key);
    create table auth.sessions (id uuid primary key, user_id uuid, created_at timestamptz default now());
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(current_setting('request.jwt.claims', true), '{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt() ->> 'sub')::uuid $$;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
    create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text);
    alter table storage.objects enable row level security;
    grant all on storage.objects to anon, authenticated;`)
  for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync(`supabase/migrations/${f}`, 'utf8'))
  for (const [role, id] of Object.entries(ID)) {
    await db.query('insert into auth.users values ($1)', [id])
    await db.query('insert into auth.sessions (id, user_id) values ($1, $1)', [id])
    await db.query('insert into people (id, name, username, role, must_change_pin) values ($1, $2, $2, $2, false)', [id, role])
  }
  await db.exec(`insert into inbox_emails (gmail_id, from_addr, subject, received_at, kind) values ('aaaaa', 'x@example.com', 'Test bill', now(), 'bill');
    insert into storage.objects (bucket_id, name) values ('inbox-files', 'a.pdf');
    insert into activity (kind, summary) values ('x', 'y')`)
}, 60_000)

const TABLES = ['people', 'pin_security', 'ip_limits', 'auth_codes', 'rate_hits', 'login_events', 'activity', 'heartbeat', 'business_info', 'inbox_status', 'inbox_emails', 'entries',
  'bank_uploads', 'bank_rules', 'bank_lines']
const add = (who: Who, extra = '') => as<{ save_entry: string }>(who, `select save_entry(null, 'eats', 'bill', 'Sample Traders', 500, 'INV-1'${extra})`)

describe('privacy', () => {
  it('covers every table', async () => {
    const r = await db.query<{ tablename: string; rowsecurity: boolean }>(`select tablename, rowsecurity from pg_tables where schemaname = 'public'`)
    expect(r.rows.map((t) => t.tablename).sort()).toEqual([...TABLES].sort())
    expect(r.rows.every((t) => t.rowsecurity)).toBe(true)
  })
  it('gives a logged-out visitor nothing', async () => {
    for (const t of TABLES) await expect(as('anon', `select * from ${t}`), t).rejects.toThrow(/permission denied/)
    expect(await as('anon', 'select * from storage.objects')).toEqual([])
    await expect(add('anon')).rejects.toThrow(/permission denied/)
  })
  it('shows the Team login no money, files or other logins', async () => {
    for (const t of ['inbox_emails', 'entries', 'bank_lines', 'bank_rules', 'bills', 'activity', 'business_info', 'inbox_status', 'login_events', 'storage.objects']) expect(await as('team', `select * from ${t}`), t).toEqual([])
    expect(await as('team', 'select username from people')).toEqual([{ username: 'team' }])
    await expect(add('team')).rejects.toThrow(/can’t do that/)
    expect(await as('team', `select * from possible_duplicates('bill', 'Sample Traders', 'INV-1', 500)`)).toEqual([])
  })
  it('lets Accounts and Raveena see the inbox, but nobody edit tables directly', async () => {
    for (const w of ['accounts', 'admin'] as const) {
      expect(await as(w, 'select subject from inbox_emails')).toHaveLength(1)
      expect(await as(w, 'select name from storage.objects')).toHaveLength(1)
      await expect(as(w, `update inbox_emails set subject = 'x'`)).rejects.toThrow(/permission denied/)
      await expect(as(w, `insert into entries (business, kind, party, amount) values ('eats', 'bill', 'xx', 1)`)).rejects.toThrow(/permission denied/)
      await expect(as(w, 'select * from pin_security')).rejects.toThrow(/permission denied/)
      await expect(as(w, `select log_it('x', 'fake', 'x', 'x')`)).rejects.toThrow(/permission denied/)
      await expect(as(w, `select end_sessions('${ID.team}')`)).rejects.toThrow(/permission denied/)
    }
    expect(await as('accounts', 'select * from login_events')).toEqual([])
  })
  it('ends a login after 7 days, when switched off, or before a PIN is chosen', async () => {
    const sees = async () => (await as('accounts', 'select 1 from inbox_emails')).length
    for (const [off, on] of [
      [`update auth.sessions set created_at = now() - interval '8 days' where id = '${ID.accounts}'`, `update auth.sessions set created_at = now()`],
      [`update people set active = false where role = 'accounts'`, `update people set active = true`],
      [`update people set must_change_pin = true where role = 'accounts'`, `update people set must_change_pin = false`]]) {
      await db.exec(off); expect(await sees()).toBe(0)
      await db.exec(on); expect(await sees()).toBe(1)
    }
  })
})

describe('entries', () => {
  it('stops duplicates unless confirmed, and needs a reason to cancel', async () => {
    const [{ save_entry: id }] = await add('accounts')
    await expect(add('accounts')).rejects.toThrow(/DUPLICATE/)
    await expect(as('accounts', `select save_entry(null, 'eats', 'bill', ' sample  traders', 999, 'inv 1')`)).rejects.toThrow(/DUPLICATE/)
    await expect(as('accounts', `select save_entry(null, 'eats', 'bill', 'Sample Traders', 500, 'INV-2')`)).rejects.toThrow(/DUPLICATE/)
    await add('accounts', ', null, null, null, null, true')
    await expect(as('accounts', `select cancel_entry($1, '')`, [id])).rejects.toThrow(/reason/)
    const [{ save_entry: pay }] = await as<{ save_entry: string }>('admin', `select save_entry(null, 'eats', 'paid', 'Sample Traders', 500, null, null, null, null, $1)`, [id])
    await expect(as('accounts', `select cancel_entry($1, 'mistake')`, [id])).rejects.toThrow(/Cancel the payment first/)
    await as('accounts', `select cancel_entry($1, 'mistake')`, [pay])
    await as('accounts', `select cancel_entry($1, 'mistake')`, [id])
    expect(await as('admin', `select 1 from activity where kind = 'entry_cancelled'`)).toHaveLength(2)
  })
  it('never ties a payment to the other business’s bill', async () => {
    const [{ save_entry: id }] = await as<{ save_entry: string }>('accounts', `select save_entry(null, 'eats', 'bill', 'Other Vendor', 70)`)
    await expect(as('accounts', `select save_entry(null, 'consultancy', 'paid', 'Other Vendor', 70, null, null, null, null, $1)`, [id])).rejects.toThrow(/other business/)
  })
  it('refuses bad amounts and missing details', async () => {
    for (const v of [`'eats', 'bill', 'Abc', 0`, `'eats', 'bill', 'Abc', -5`, `null, 'bill', 'Abc', 5`, `'eats', null, 'Abc', 5`, `'eats', 'bill', ' ', 5`]) {
      await expect(as('accounts', `select save_entry(null, ${v})`), v).rejects.toThrow(/Please/)
    }
  })
  it('moves an email through its steps', async () => {
    const [{ id }] = await as<{ id: string }>('accounts', 'select id from inbox_emails')
    await as('accounts', `select save_entry($1, 'eats', 'bill', 'From Email Ltd', 12)`, [id])
    await expect(as('accounts', `select set_email_status($1, 'ignored')`, [id])).rejects.toThrow(/Cancel them first/)
    await as('accounts', `select set_email_status($1, 'done')`, [id])
    expect(await as('admin', 'select status from inbox_emails')).toEqual([{ status: 'done' }])
  })
})

describe('bank and automatic bills', () => {
  const line = (date: string, pos: number, narration: string, out: number, inn: number, balance: number, ref = 'R1') =>
    ({ date, pos, narration, ref, out, in: inn, balance })
  const upload = (who: Who, lines: unknown[], last4 = '1111', from = '2026-12-01', opening = 1000) =>
    as<{ add_bank_statement: { added: number; skipped: number; gap: boolean } }>(who,
      `select add_bank_statement('eats', $1, 'statement.xls', $2, '2026-12-05', $3, 0, $4)`, [last4, from, opening, JSON.stringify(lines)])
  const email = async (gmail: string, thread: string, kind: string, guess: object, business: string | null = 'eats') => {
    const r = await db.query<{ id: string }>(`insert into inbox_emails (gmail_id, thread_id, from_addr, subject, received_at, kind, business, guess)
      values ($1, $2, $1 || '@example.com', 'Payment request', '2026-12-01', $3, $4, $5) returning id`, [gmail, thread, kind, business, JSON.stringify(guess)])
    await db.query('select auto_email($1)', [r.rows[0].id])
    return r.rows[0].id
  }

  it('makes a bill from a clear email, files replies with it, and asks a person when unclear', async () => {
    await email('req01', 't1', 'request', { vendor: 'Delta Spices Pvt Ltd', amount: 2360, bill_no: 'DS/9' })
    await email('rep01', 't1', 'paid', {})
    expect(await as('accounts', `select party, amount, state from bills where party like 'Delta%'`)).toEqual([{ party: 'Delta Spices Pvt Ltd', amount: '2360.00', state: 'said' }])
    expect(await as('accounts', `select status from inbox_emails where gmail_id in ('req01', 'rep01')`)).toEqual([{ status: 'done' }, { status: 'done' }])
    const unsure = await email('req02', 't2', 'request', { vendor: 'Gamma Packs' }, null)
    expect(await as('accounts', 'select problem from inbox_emails where id = $1', [unsure])).toEqual([{ problem: 'Which business is this for?' }])
    await expect(as('team', `select fill_email($1, 'eats', '{"amount": "450"}')`, [unsure])).rejects.toThrow(/can’t do that/)
    await expect(as('accounts', `select fill_email($1, 'eats', '{"amount": "4,50"}')`, [unsure])).rejects.toThrow(/amount/)
    expect(await as('accounts', `select fill_email($1, 'eats', '{"amount": "450", "evil": "x"}')`, [unsure])).toEqual([{ fill_email: 'bill' }])
    await email('req03', 't3', 'request', { vendor: 'Gamma Packs', amount: 450 })
    expect(await as('accounts', `select problem from inbox_emails where gmail_id = 'req03'`)).toEqual([{ problem: 'Looks like a bill we already have.' }])
    await email('mon01', 't4', 'money_in', { amount: 900 })
    expect(await as('accounts', `select status from inbox_emails where gmail_id = 'mon01'`)).toEqual([{ status: 'done' }])
  })

  it('takes each bank line once, keeps two identical payments, and sorts by rules and bills', async () => {
    await expect(upload('accounts', [line('2026-12-01', 1, 'x', 5, 0, 995)])).rejects.toThrow(/isn’t set up/)
    await db.exec(`update business_info set account_last4 = '1111' where business = 'eats'`)
    await expect(upload('accounts', [line('2026-12-01', 1, 'x', 5, 0, 995)], '2222')).rejects.toThrow(/ending 2222/)
    await expect(upload('team', [line('2026-12-01', 1, 'x', 5, 0, 995)])).rejects.toThrow(/can’t do that/)
    const lines = [
      line('2026-12-01', 1, 'UPI-FACEBOOK INDIA ONLIN-X', 500, 0, 500),
      line('2026-12-02', 1, 'NEFT DR-HDFC0000001-DELTA SPICES PVT LTD-NETBANK', 2360, 0, 140, 'N1'),
      line('2026-12-03', 1, 'UPI-RAMESH TEA STALL-PAYTM', 20, 0, 120, 'U9'),
      line('2026-12-03', 2, 'UPI-RAMESH TEA STALL-PAYTM', 20, 0, 100, 'U9'),
      line('2026-12-04', 1, 'NEFT DR-HDFC0000001-GPK ENTERPRISE-NETBANK', 450, 0, 50, 'N2'),
    ]
    expect((await upload('accounts', lines))[0].add_bank_statement).toMatchObject({ added: 5, skipped: 0, gap: false })
    expect((await upload('admin', lines))[0].add_bank_statement).toMatchObject({ added: 0, skipped: 5 })
    const got = await as<{ narration: string; category: string | null; sorted_how: string | null }>('accounts',
      `select narration, category, sorted_how, suggest_bill is not null as suggested from bank_lines order by txn_date, pos`)
    expect(got.map((l) => [l.category, l.sorted_how])).toEqual([['expense', 'rule'], ['vendor', 'match'], [null, null], [null, null], [null, null]])
    expect(got[4]).toMatchObject({ suggested: true })   // same amount as the Gamma Packs bill, but the name doesn't match
    expect(await as('accounts', `select state from bills where party like 'Delta%'`)).toEqual([{ state: 'bank' }])
  })

  it('lets a person sort lines, remember them, and confirm a match', async () => {
    const ids = await as<{ id: string; narration: string; suggest_bill: string }>('accounts', 'select id, narration, suggest_bill from bank_lines where category is null order by txn_date, pos')
    await as('accounts', `select sort_lines($1, 'expense', 'Tea', 'ramesh tea stall')`, [[ids[0].id]])
    expect(await as('accounts', 'select count(*)::int n from bank_lines where category is null')).toEqual([{ n: 1 }])   // the second tea line was sorted by the new rule
    await expect(as('accounts', `select sort_lines($1, 'magic', 'X')`, [[ids[2].id]])).rejects.toThrow(/choose/)
    await as('accounts', 'select link_bill($1, $2)', [ids[2].id, ids[2].suggest_bill])
    expect(await as('accounts', `select state from bills where party = 'Gamma Packs'`)).toEqual([{ state: 'bank' }])
    await expect(as('accounts', `select delete_rule(id) from bank_rules where match = 'ramesh tea stall'`)).resolves.toHaveLength(1)
    await expect(as('team', 'select * from bank_balances()')).resolves.toEqual([])
    expect(await as('accounts', 'select business, balance from bank_balances()')).toEqual([{ business: 'eats', balance: '50.00' }])
  })

  it('files replies with the first email, uses the sender as the vendor, and remembers the business', async () => {
    let tick = 0
    const add = async (gmail: string, thread: string, from: string, name: string | null, business: string | null, guess: object) => {
      const r = await db.query<{ id: string }>(`insert into inbox_emails (gmail_id, thread_id, from_addr, from_name, subject, received_at, kind, business, guess)
        values ($1, $2, $3, $4, 'Invoice', now() + make_interval(secs => $7), 'bill', $5, $6) returning id`, [gmail, thread, from, name, business, JSON.stringify(guess), ++tick])
      return (await db.query<{ auto_email: string }>('select auto_email($1)', [r.rows[0].id])).rows[0].auto_email
    }
    expect(await add('pr001', 't20', 'bills@printer.example', 'Sample Printers', 'consultancy', { amount: 300 })).toBe('bill')
    expect(await as('accounts', `select party from bills where party = 'Sample Printers'`)).toHaveLength(1)
    // Next month: same sender, business not written anywhere.
    expect(await add('pr002', 't21', 'bills@printer.example', 'Sample Printers', null, { amount: 410 })).toBe('bill')
    expect(await as('accounts', `select business from bills where party = 'Sample Printers' and amount = 410`)).toEqual([{ business: 'consultancy' }])
    // Two waiting emails from a new vendor: sorting out one tells the other which business.
    await add('np001', 't23', 'acc@newprint.example', 'New Print', null, { amount: 100 })
    await add('np002', 't24', 'acc@newprint.example', 'New Print', null, {})
    const [{ id }] = await as<{ id: string }>('accounts', `select id from inbox_emails where gmail_id = 'np001'`)
    expect(await as('accounts', `select fill_email($1, 'eats')`, [id])).toEqual([{ fill_email: 'bill' }])
    expect(await as('accounts', `select business, problem from inbox_emails where gmail_id = 'np002'`)).toEqual([{ business: 'eats', problem: 'Couldn’t read the amount.' }])
    // A conversation whose first email still needs a person: the reply doesn't add a second problem.
    expect(await add('cv001', 't22', 'team@atomeats.com', 'Team', 'eats', {})).toBe('problem')
    expect(await add('cv002', 't22', 'team@atomeats.com', 'Team', 'eats', {})).toBe('filed')
  })
})
