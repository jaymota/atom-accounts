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

const TABLES = ['people', 'pin_security', 'ip_limits', 'auth_codes', 'rate_hits', 'login_events', 'activity', 'heartbeat', 'business_info', 'inbox_status', 'inbox_emails', 'entries']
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
    for (const t of ['inbox_emails', 'entries', 'activity', 'business_info', 'inbox_status', 'login_events', 'storage.objects']) expect(await as('team', `select * from ${t}`), t).toEqual([])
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
