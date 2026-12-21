// The only list people need to work through: what the system couldn't do on its own.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button, Card, ErrorBox, Input, OkBox, Select, UpiTag } from '../components/ui'
import { readBill, type Gstins } from '../../supabase/functions/_shared/classify'
import { useBusiness } from '../lib/business'
import { inboxChanged } from '../lib/counts'
import { BUSINESS_NAMES, inr, istDate, type Business } from '../lib/format'
import { CATEGORY_NAMES, bankParty, isUpi } from '../lib/bank'
import type { Email, Entry } from '../lib/inbox'
import { supabase } from '../lib/supabase'

interface Line {
  id: string; txn_date: string; narration: string; amount_in: number; amount_out: number
  suggest_bill: string | null; bill?: Entry | null
}

type Group = { total: number; lines: unknown[] }
const count = (gs: Group[]) => gs.reduce((n, g) => n + g.lines.length, 0)
const sum = (gs: Group[]) => gs.reduce((n, g) => n + g.total, 0)
const nice = (s: string) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())

export default function Problems() {
  const { business } = useBusiness()
  const [emails, setEmails] = useState<Email[] | null>(null)
  const [lines, setLines] = useState<Line[] | null>(null)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')

  const load = useCallback(async () => {
    if (!business) return
    const { data: info } = await supabase.from('business_info').select('track_from').eq('business', business).maybeSingle()
    const [{ data: em, error: e1 }, { data: ls, error: e2 }] = await Promise.all([
      supabase.from('inbox_emails').select('id, gmail_id, subject, from_addr, from_name, received_at, files, business, guess, bank_change, problem')
        .eq('status', 'new').not('problem', 'is', null).or(`business.eq.${business},business.is.null`).order('received_at').limit(200),
      supabase.from('bank_lines').select('id, txn_date, narration, amount_in, amount_out, suggest_bill, bill:entries!bank_lines_suggest_bill_fkey(*)')
        .eq('business', business).is('category', null).gte('txn_date', info?.track_from ?? '2026-12-01').order('txn_date').limit(2000),
    ])
    setError(e1?.message ?? e2?.message ?? '')
    setEmails((em ?? []) as unknown as Email[])
    setLines((ls ?? []).map((l) => ({ ...l, amount_in: Number(l.amount_in), amount_out: Number(l.amount_out) })) as unknown as Line[])
  }, [business])
  useEffect(() => { load() }, [load])
  const changed = (msg: string) => { setDone(msg); load(); inboxChanged() }

  const matches = lines?.filter((l) => l.suggest_bill && l.bill) ?? []
  const groups = useMemo(() => {
    const m = new Map<string, { key: string; name: string; match: string; dir: 'in' | 'out'; upi: boolean; lines: Line[]; total: number }>()
    for (const l of lines ?? []) {
      if (l.suggest_bill && l.bill) continue
      const p = bankParty(l.narration)
      const dir = l.amount_in > 0 ? 'in' : 'out'
      const upi = isUpi(l.narration)
      const key = `${upi}|${dir}|${p.name}`
      const g = m.get(key) ?? { key, name: p.name, match: p.match, dir, upi, lines: [], total: 0 }
      g.lines.push(l); g.total += l.amount_in || l.amount_out
      m.set(key, g)
    }
    return [...m.values()].sort((a, b) => b.total - a.total)
  }, [lines])

  const others = groups.filter((g) => !g.upi)
  const upis = groups.filter((g) => g.upi)
  const upiIn = upis.filter((g) => g.dir === 'in'), upiOut = upis.filter((g) => g.dir === 'out')

  if (!business) return null
  const nothing = emails?.length === 0 && lines?.length === 0
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-brand">Problems</h2>
        <p className="text-sm text-stone-600">Only what the system couldn’t sort out by itself. Each answer is remembered, so the same thing doesn’t come back.</p>
      </div>
      {error && <ErrorBox>{error}</ErrorBox>}
      <OkBox>{done}</OkBox>
      {nothing && <Card><p className="text-stone-700">Nothing needs a person right now.</p></Card>}

      {!!emails?.length && (
        <section className="space-y-2">
          <h3 className="font-bold text-stone-800">Emails we couldn’t turn into a bill ({emails.length})</h3>
          {emails.map((e) => <EmailFix key={e.id} email={e} business={business} onDone={changed} onError={setError} />)}
        </section>
      )}

      {matches.length > 0 && (
        <section className="space-y-2">
          <h3 className="font-bold text-stone-800">Is this payment for this bill? ({matches.length})</h3>
          {matches.map((l) => (
            <Card key={l.id}>
              <p className="text-sm text-stone-700"><b>{inr(l.amount_out)}</b> paid on {istDate(l.txn_date)}: <span className="text-stone-500">{l.narration}</span></p>
              <p className="mt-1 text-sm">Bill from <b>{l.bill!.party}</b>{l.bill!.bill_no && ` (${l.bill!.bill_no})`}, {inr(Number(l.bill!.amount))}</p>
              <div className="mt-2 flex gap-2">
                <Button className="!min-h-10 text-sm" onClick={async () => {
                  const { error: e } = await supabase.rpc('link_bill', { p_line: l.id, p_bill: l.suggest_bill })
                  if (e) setError(e.message); else changed(`Matched to ${l.bill!.party}.`)
                }}>Yes, same</Button>
                <Button tone="plain" className="!min-h-10 text-sm" onClick={async () => {
                  const { error: e } = await supabase.rpc('link_bill', { p_line: l.id, p_bill: null })
                  if (e) setError(e.message); else load()
                }}>No</Button>
              </div>
            </Card>
          ))}
        </section>
      )}

      {others.length > 0 && (
        <section className="space-y-2">
          <h3 className="font-bold text-stone-800">Bank transfers, cards and cheques to explain ({count(others)}, grouped by name)</h3>
          <p className="text-sm text-stone-600">Say once what a name is. With “Remember”, future lines with that name are sorted by themselves.</p>
          {others.map((g) => <GroupFix key={g.key} group={g} onDone={changed} onError={setError} />)}
        </section>
      )}

      {upis.length > 0 && (
        <section className="space-y-3 rounded-2xl border-2 border-sky-300 bg-sky-50 p-3">
          <div>
            <h3 className="font-bold text-sky-900">UPI payments to explain ({count(upis)})</h3>
            <p className="text-sm text-sky-900/80">
              In: <b>{inr(sum(upiIn))}</b> ({count(upiIn)} lines) · Out: <b>{inr(sum(upiOut))}</b> ({count(upiOut)} lines)
            </p>
          </div>
          {upiIn.length > 0 && <h4 className="text-sm font-bold uppercase tracking-wide text-sky-900">UPI money in</h4>}
          {upiIn.map((g) => <GroupFix key={g.key} group={g} onDone={changed} onError={setError} />)}
          {upiOut.length > 0 && <h4 className="text-sm font-bold uppercase tracking-wide text-sky-900">UPI money out</h4>}
          {upiOut.map((g) => <GroupFix key={g.key} group={g} onDone={changed} onError={setError} />)}
        </section>
      )}
    </div>
  )
}

function GroupFix({ group: g, onDone, onError }: {
  group: { name: string; match: string; dir: 'in' | 'out'; upi: boolean; lines: Line[]; total: number }
  onDone: (m: string) => void; onError: (m: string) => void
}) {
  const [cat, setCat] = useState(g.dir === 'in' ? 'customer' : 'vendor')
  const [party, setParty] = useState(nice(g.name))
  const [remember, setRemember] = useState(g.match.length >= 3)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  return (
    <Card>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="font-semibold">{g.upi && <UpiTag />}{g.name || '(no name)'} <span className="text-sm font-normal text-stone-500">· {g.dir === 'in' ? 'money in' : 'money out'}</span></div>
        <div className="text-sm"><b>{inr(g.total)}</b> · {g.lines.length} line{g.lines.length === 1 ? '' : 's'}</div>
      </div>
      <button type="button" className="mt-1 text-xs text-stone-500 underline" onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show'} the lines</button>
      {open && (
        <ul className="mt-1 space-y-0.5 text-xs text-stone-600">
          {g.lines.slice(0, 20).map((l) => <li key={l.id}>{istDate(l.txn_date)} · {inr(l.amount_in || l.amount_out)} · {l.narration}</li>)}
          {g.lines.length > 20 && <li>…and {g.lines.length - 20} more</li>}
        </ul>
      )}
      <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
        <Select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="What is it">
          {Object.entries(CATEGORY_NAMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        <Input value={party} onChange={(e) => setParty(e.target.value)} aria-label="Name" placeholder="Name" />
        <Button className="!min-h-12" disabled={busy} onClick={async () => {
          setBusy(true)
          const { error: e } = await supabase.rpc('sort_lines', { p_lines: g.lines.map((l) => l.id), p_category: cat, p_party: party, p_remember: remember ? g.match : null })
          setBusy(false)
          if (e) onError(e.message); else onDone(`${party}: ${CATEGORY_NAMES[cat]}${remember ? ', remembered' : ''}.`)
        }}>Save</Button>
      </div>
      {g.match.length >= 3 && (
        <label className="mt-2 flex items-center gap-2 text-sm text-stone-700">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="h-4 w-4" />
          Remember: lines with “{g.match}” are always this
        </label>
      )}
    </Card>
  )
}

function EmailFix({ email: e, business, onDone, onError }: { email: Email; business: Business; onDone: (m: string) => void; onError: (m: string) => void }) {
  const [biz, setBiz] = useState<Business | null>(e.business)
  const [vendor, setVendor] = useState(e.guess.vendor ?? '')
  const [amount, setAmount] = useState(e.guess.amount ? String(e.guess.amount) : '')
  const [billNo, setBillNo] = useState(e.guess.bill_no ?? '')
  const [due, setDue] = useState(e.guess.due_date ?? '')
  const [fromPdf, setFromPdf] = useState('')
  const [busy, setBusy] = useState(false)
  const needsEmailPage = e.bank_change || /already have/.test(e.problem ?? '')

  // Read the attached PDF in the browser to fill in what the email didn't say.
  useEffect(() => {
    const pdf = e.files.find((f) => f.path && /\.pdf$/i.test(f.name))
    if (!pdf || needsEmailPage || (e.guess.vendor && e.guess.amount)) return
    let stop = false
    ;(async () => {
      const [{ data }, { data: info }] = await Promise.all([
        supabase.storage.from('inbox-files').download(pdf.path!),
        supabase.from('business_info').select('business, gstin'),
      ])
      if (!data || stop) return
      const { pdfText } = await import('../lib/pdf')
      const gst = Object.fromEntries((info ?? []).map((r) => [r.business, r.gstin])) as Gstins
      const g = readBill(await pdfText(await data.arrayBuffer()), gst)
      if (stop) return
      if (g.vendor) setVendor((v) => v || g.vendor!)
      if (g.amount) setAmount((a) => a || String(g.amount))
      if (g.bill_no) setBillNo((b) => b || g.bill_no!)
      if (g.due_date) setDue((d) => d || g.due_date!)
      if (g.business) setBiz((b) => b ?? g.business!)
      if (g.vendor || g.amount) setFromPdf(pdf.name)
    })().catch(() => {})
    return () => { stop = true }
  }, [e, needsEmailPage])

  async function save() {
    setBusy(true)
    const guess: Record<string, string> = {}
    if (vendor.trim()) guess.vendor = vendor.trim()
    if (amount.trim()) guess.amount = amount.replace(/[,₹\s]/g, '')
    if (billNo.trim()) guess.bill_no = billNo.trim()
    if (due) guess.due_date = due
    const { data, error } = await supabase.rpc('fill_email', { p_email: e.id, p_business: biz, p_guess: guess })
    setBusy(false)
    if (error) onError(error.message)
    else if (data === 'bill') onDone(`Bill added: ${vendor}, ${inr(Number(guess.amount))}.`)
    else onError('Still not enough to make a bill. Please fill in the business, vendor and amount.')
  }
  async function ignore() {
    const { error } = await supabase.rpc('set_email_status', { p_email: e.id, p_status: 'ignored' })
    if (error) onError(error.message); else onDone('Email set aside.')
  }

  return (
    <Card className={e.bank_change ? 'border-red-300' : ''}>
      <div className="flex flex-wrap justify-between gap-2">
        <Link to={`/email/${e.id}`} className="font-semibold text-brand underline-offset-2 hover:underline">{e.subject || '(no subject)'}</Link>
        <span className="text-xs text-stone-500">{e.from_name || e.from_addr} · {istDate(e.received_at)}</span>
      </div>
      <p className={`mt-1 text-sm font-semibold ${e.bank_change ? 'text-red-700' : 'text-amber-800'}`}>{e.problem}</p>
      {needsEmailPage ? (
        <div className="mt-2 flex gap-2">
          <Link to={`/email/${e.id}`} className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white">Open the email</Link>
          <Button tone="plain" className="!min-h-10 text-sm" onClick={ignore}>Not a bill</Button>
        </div>
      ) : (
        <>
          {fromPdf && <p className="mt-1 text-xs text-stone-500">Filled in from {fromPdf}: please check.</p>}
          <div className="mt-2 flex flex-wrap gap-2">
            {(['eats', 'consultancy'] as Business[]).map((b) => (
              <button key={b} type="button" onClick={() => setBiz(b)}
                className={`rounded-full px-3 py-1.5 text-sm font-semibold ${biz === b ? 'bg-brand text-white' : 'border border-stone-300 bg-white text-stone-700'}`}>
                {BUSINESS_NAMES[b]}
              </button>
            ))}
          </div>
          <div className="mt-2 grid gap-2 sm:grid-cols-4">
            <Input value={vendor} onChange={(x) => setVendor(x.target.value)} placeholder="Vendor" aria-label="Vendor" className="sm:col-span-2" />
            <Input value={amount} onChange={(x) => setAmount(x.target.value)} placeholder="Amount ₹" inputMode="decimal" aria-label="Amount" />
            <Input value={billNo} onChange={(x) => setBillNo(x.target.value)} placeholder="Bill no. (optional)" aria-label="Bill number" />
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <label className="text-sm text-stone-600">Due <input type="date" value={due} onChange={(x) => setDue(x.target.value)} className="ml-1 rounded border border-stone-300 px-2 py-1" /></label>
            <Button className="!min-h-10 text-sm" disabled={busy || !biz} onClick={save}>Add to To pay</Button>
            <Button tone="plain" className="!min-h-10 text-sm" onClick={ignore}>Not a bill</Button>
          </div>
          {biz && biz !== business && <p className="mt-1 text-xs text-stone-500">This will go to {BUSINESS_NAMES[biz]}.</p>}
        </>
      )}
    </Card>
  )
}
