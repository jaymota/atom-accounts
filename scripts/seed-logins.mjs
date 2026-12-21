// One-time setup: creates the logins and our GST numbers from private files, and gives each login a
// first PIN. Usage:  node scripts/seed-logins.mjs <project-ref>
//   scratch/logins.json    [{ "name": "Accounts", "username": "accounts", "role": "accounts", "email": "…" }, …]
//   scratch/business.json  { "eats": "<GSTIN>", "consultancy": "<GSTIN>" }
// First PINs go to scratch/first-pins.txt (never uploaded). Logins that exist already are skipped.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import bcrypt from 'bcryptjs'
import { createClient } from '@supabase/supabase-js'
import { randomPin } from '../supabase/functions/_shared/pin.ts'

const REF = process.argv[2]
if (!/^[a-z]{20}$/.test(REF ?? '')) throw new Error('Give the project ref, e.g. node scripts/seed-logins.mjs abcdefghijklmnopqrst')
const keys = JSON.parse(execFileSync('bash', ['scripts/sb.sh', 'projects', 'api-keys', '--project-ref', REF, '-o', 'json'], { stdio: ['ignore', 'pipe', 'ignore'] }))
const serviceKey = keys.find((k) => k.name === 'service_role')?.api_key
if (!serviceKey) throw new Error('Could not get the service key from the Supabase tool.')
const db = createClient(`https://${REF}.supabase.co`, serviceKey, { auth: { persistSession: false } })

if (existsSync('scratch/business.json')) {
  for (const [business, gstin] of Object.entries(JSON.parse(readFileSync('scratch/business.json', 'utf8')))) {
    if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/.test(gstin)) throw new Error(`GSTIN for ${business} doesn't look right`)
    const { error } = await db.from('business_info').update({ gstin }).eq('business', business)
    if (error) throw error
  }
  console.log('GST numbers saved')
}

const lines = ['Atom Accounts first PINs. Each login must choose its own PIN the first time. Pass them on in person or by phone.', '']
for (const p of JSON.parse(readFileSync('scratch/logins.json', 'utf8'))) {
  const { data: existing } = await db.from('people').select('id').eq('username', p.username).maybeSingle()
  if (existing) { console.log(`skip ${p.username} (exists)`); continue }
  const { data: created, error } = await db.auth.admin.createUser({ email: `${crypto.randomUUID()}@people.accounts.atomconsulting.in`, email_confirm: true })
  if (error) throw error
  const { error: insErr } = await db.from('people').insert({ id: created.user.id, name: p.name, username: p.username, role: p.role, email: p.email ?? null })
  if (insErr) { await db.auth.admin.deleteUser(created.user.id); throw insErr }
  const pin = randomPin()
  const { error: pinErr } = await db.from('pin_security').insert({ person_id: created.user.id, pin_hash: await bcrypt.hash(pin, 12) })
  if (pinErr) throw pinErr
  await db.from('activity').insert({ kind: 'person_added', summary: `Set-up added the ${p.name} login`, entity_type: 'person', entity_id: created.user.id })
  lines.push(`${p.name.padEnd(12)} login name: ${p.username.padEnd(10)} first PIN: ${pin}`)
  console.log(`added ${p.username}`)
}
writeFileSync('scratch/first-pins.txt', lines.join('\n') + '\n', { mode: 0o600 })
console.log('First PINs saved in scratch/first-pins.txt')
