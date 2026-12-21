// Receives emails from the Google Apps Script running inside the accounts@ mailbox.
// Only that script knows INBOX_KEY. It may:
//   { check: [ids] }            → which of these emails we don't have yet
//   { ping: true, found }       → "I looked", so the website can show when the mailbox was last checked
//   { id, threadId, from, … }   → one email
// Emails that aren't about money are kept as one line only: no text, no files. Replies in a
// conversation that is about money are always kept.
import { adminDb, json } from '../_shared/server.ts'
import { bankChanged, findBusiness, findKind, guessEmail, hideAccounts, newPart } from '../_shared/classify.ts'

const OK_FILE = /\.(pdf|xlsx?|xlsm|csv|docx?|png|jpe?g|webp)$/i
const MAX_FILE = 10 * 1024 * 1024

function sameKey(a: string, b: string): boolean {
  if (!b || a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return d === 0
}
const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(req, { error: 'Not allowed' }, 405)
  if (!sameKey(req.headers.get('x-inbox-key') ?? '', Deno.env.get('INBOX_KEY') ?? '')) return json(req, { error: 'Not allowed' }, 403)
  let m: Record<string, unknown>
  try { m = await req.json() } catch { return json(req, { error: 'Bad email' }, 400) }
  const db = adminDb()

  if (m.ping) {
    const { error } = await db.from('inbox_status').update({ last_check_at: new Date().toISOString(), last_found: Number(m.found) || 0 }).eq('id', 1)
    return error ? json(req, { error: error.message }, 500) : json(req, { ok: true })
  }
  if (Array.isArray(m.check)) {
    const ids = m.check.map(String).slice(0, 200)
    const { data, error } = await db.from('inbox_emails').select('gmail_id').in('gmail_id', ids)
    if (error) return json(req, { error: error.message }, 500)
    const have = new Set((data ?? []).map((r) => r.gmail_id))
    return json(req, { ok: true, wanted: ids.filter((i) => !have.has(i)) })
  }

  const gmailId = String(m.id ?? '')
  const from = String(m.from ?? '').toLowerCase().trim()
  const when = new Date(String(m.date ?? ''))
  if (!/^[\w-]{5,64}$/.test(gmailId) || !from || isNaN(when.getTime())) return json(req, { error: 'Bad email' }, 400)
  const { data: seen } = await db.from('inbox_emails').select('id').eq('gmail_id', gmailId).maybeSingle()
  if (seen) return json(req, { ok: true, duplicate: true })

  const subject = hideAccounts(String(m.subject ?? '')).slice(0, 500)
  const body = hideAccounts(String(m.body ?? '')).slice(0, 20000)
  const sent = (Array.isArray(m.attachments) ? m.attachments : []).slice(0, 15) as { name?: string; mime?: string; data?: string; problem?: string }[]
  const names = sent.map((a) => String(a.name ?? ''))
  // Earlier emails in the same conversation that were about money.
  const { data: earlier } = m.threadId
    ? await db.from('inbox_emails').select('kind, business').eq('thread_id', String(m.threadId)).neq('kind', 'other').order('received_at', { ascending: false })
    : { data: [] as { kind: string; business: string | null }[] }
  let kind = findKind(subject, body, names)
  // A reply with only a picture, after a payment request, is usually the payment screenshot.
  if (kind === 'other' && earlier?.some((e) => e.kind === 'request') && sent.some((a) => /^image\//.test(String(a.mime ?? '')))) kind = 'paid'
  // Replies in a money conversation are always kept, even short ones.
  const keep = kind !== 'other' || !!earlier?.length
  const needsLook = kind !== 'other' || sent.length > 0

  // Files first: if one fails, nothing is saved and the script tries the whole email again next time.
  const files: { path?: string; name: string; mime?: string; size?: number; problem?: string }[] = []
  for (const [i, a] of (keep ? sent : []).entries()) {
    const name = String(a.name ?? 'file').slice(0, 120)
    if (!a.data) { files.push({ name, problem: a.problem ?? 'Not sent. Open the email to see it.' }); continue }
    if (!OK_FILE.test(name)) { files.push({ name, problem: 'This kind of file isn’t kept here. Open the email to see it.' }); continue }
    const bytes = fromBase64(a.data)
    if (bytes.length > MAX_FILE) { files.push({ name, problem: 'Too big to keep here. Open the email to see it.' }); continue }
    const path = `${gmailId}/${i}-${name.replace(/[^\w.-]+/g, '-')}`
    const { error } = await db.storage.from('inbox-files').upload(path, bytes, { contentType: a.mime || undefined, upsert: true })
    if (error) return json(req, { error: `File not saved: ${error.message}` }, 500)
    files.push({ path, name, mime: a.mime, size: bytes.length })
  }

  const { data: info } = await db.from('business_info').select('business, gstin')
  const gst = Object.fromEntries((info ?? []).map((r) => [r.business, r.gstin]))
  // File names often say it ("Atom consultancy 237.pdf"). A short reply ("Payment done") often
  // says nothing about the business: then use the conversation's.
  const about = `${subject} ${names.join(' ')}`
  const business = findBusiness(about, newPart(body), gst) ?? findBusiness(about, body, gst) ?? earlier?.find((e) => e.business)?.business ?? null
  const { data: saved, error } = await db.from('inbox_emails').insert({
    gmail_id: gmailId, thread_id: String(m.threadId ?? '') || null, from_addr: from, from_name: String(m.fromName ?? '').slice(0, 200) || null,
    subject, received_at: when.toISOString(), body_text: keep ? body : null, files, kind, business,
    guess: keep ? guessEmail(subject, body) : {}, bank_change: keep && bankChanged(subject, body),
    status: keep && needsLook ? 'new' : 'ignored',
  }).select('id').maybeSingle()
  if (error && error.code !== '23505') return json(req, { error: error.message }, 500)
  // Make the bill by itself when everything is clear, or note why a person is needed.
  let result = 'stored'
  if (saved) {
    const { data: r, error: autoErr } = await db.rpc('auto_email', { p_email: saved.id })
    if (autoErr) console.error('auto_email failed:', autoErr.message)
    else result = String(r)
  }
  return json(req, { ok: true, kind, result })
})
