// One email: read it, open its files, record what it means (one or more entries), then mark it done.
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Badge, Button, Card, ErrorBox, Field, Input, OkBox, Select } from '../components/ui'
import { useBusiness } from '../lib/business'
import { inboxChanged } from '../lib/counts'
import { BUSINESS_NAMES, inr, istDate, istDateTime, type Business } from '../lib/format'
import { EMAIL_COLUMNS, ENTRY_NAMES, KIND_NAMES, gmailLink, type Email, type Entry, type EntryKind, type FileRef } from '../lib/inbox'
import { supabase } from '../lib/supabase'
import { readBill, type Gstins } from '../../supabase/functions/_shared/classify'

const KIND_FOR: Record<Email['kind'], EntryKind> = { request: 'bill', bill: 'bill', paid: 'paid', expense: 'expense', money_in: 'money_in', other: 'bill' }

interface Form { business: Business | ''; kind: EntryKind; party: string; amount: string; bill_no: string; bill_date: string; due_date: string; note: string; pays: string }
interface Dup { id: string; party: string; bill_no: string | null; amount: number; business: Business; created_at: string; why: string }

async function openFile(f: FileRef) {
  if (!f.path) return
  const { data, error } = await supabase.storage.from('inbox-files').createSignedUrl(f.path, 120)
  if (error || !data) return alert('Could not open the file. Please try again.')
  window.open(data.signedUrl, '_blank', 'noopener')
}

export default function EmailPage() {
  const { id } = useParams()
  const nav = useNavigate()
  const { business } = useBusiness()
  const [email, setEmail] = useState<Email | null>(null)
  const [thread, setThread] = useState<Pick<Email, 'id' | 'subject' | 'received_at' | 'from_name' | 'from_addr' | 'kind'>[]>([])
  const [entries, setEntries] = useState<Entry[]>([])
  const [parties, setParties] = useState<string[]>([])
  const [openBills, setOpenBills] = useState<Entry[]>([])
  const [gst, setGst] = useState<Gstins>({})
  const [form, setForm] = useState<Form | null>(null)
  const [reading, setReading] = useState('')
  const [dups, setDups] = useState<Dup[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [ok, setOk] = useState('')

  const load = useCallback(async () => {
    const { data, error: e } = await supabase.from('inbox_emails').select(EMAIL_COLUMNS).eq('id', id!).maybeSingle()
    if (e || !data) { setError(e?.message ?? 'Email not found.'); return }
    const em = data as unknown as Email
    setEmail(em)
    const [{ data: en }, { data: th }] = await Promise.all([
      supabase.from('entries').select('*').eq('email_id', em.id).order('created_at'),
      em.thread_id ? supabase.from('inbox_emails').select('id, subject, received_at, from_name, from_addr, kind').eq('thread_id', em.thread_id).neq('id', em.id).order('received_at') : Promise.resolve({ data: [] }),
    ])
    setEntries((en ?? []) as Entry[])
    setThread((th ?? []) as typeof thread)
    setForm((f) => f ?? {
      business: em.business ?? business ?? '', kind: KIND_FOR[em.kind], party: em.guess.vendor ?? '', amount: em.guess.amount ? String(em.guess.amount) : '',
      bill_no: em.guess.bill_no ?? '', bill_date: '', due_date: '', note: em.guess.project ? `Project: ${em.guess.project}` : '', pays: '',
    })
  }, [id, business])

  useEffect(() => { load() }, [load])
  useEffect(() => {
    // Names used before, newest first, so the same vendor is spelled the same way every time.
    supabase.from('entries').select('party').is('cancelled_at', null).order('created_at', { ascending: false }).limit(1000)
      .then(({ data }) => setParties([...new Set((data ?? []).map((r) => r.party as string))]))
    supabase.from('business_info').select('business, gstin').then(({ data }) => setGst(Object.fromEntries((data ?? []).map((r) => [r.business, r.gstin]))))
  }, [])

  const set = (k: keyof Form, v: string) => { setForm((f) => f && { ...f, [k]: v }); setDups([]); setOk('') }

  // A payment can be tied to an unpaid bill from the same name.
  useEffect(() => {
    if (form?.kind !== 'paid' || !form.business || form.party.trim().length < 2) { setOpenBills([]); return }
    supabase.from('entries').select('*').eq('kind', 'bill').eq('business', form.business).is('cancelled_at', null)
      .ilike('party', form.party.trim().replace(/[%_]/g, '')).order('created_at', { ascending: false }).limit(20)
      .then(async ({ data }) => {
        const bills = (data ?? []) as Entry[]
        const { data: paid } = await supabase.from('entries').select('pays').in('pays', bills.map((b) => b.id)).is('cancelled_at', null)
        const done = new Set((paid ?? []).map((p) => p.pays))
        setOpenBills(bills.filter((b) => !done.has(b.id)))
      })
  }, [form?.kind, form?.business, form?.party])

  const readPdf = async (f: FileRef) => {
    if (!f.path) return
    setReading(f.name); setError('')
    try {
      const { data, error: e } = await supabase.storage.from('inbox-files').download(f.path)
      if (e || !data) throw new Error('Could not open the file.')
      const { pdfText } = await import('../lib/pdf') // the PDF reader is big: load it only when needed
      const g = readBill(await pdfText(await data.arrayBuffer()), gst)
      if (!g.vendor && !g.amount && !g.bill_no) throw new Error('Couldn’t read this bill (it may be a scanned picture). Please type the details.')
      setForm((fm) => fm && {
        ...fm, business: g.business ?? fm.business, party: g.vendor ?? fm.party, amount: g.amount ? String(g.amount) : fm.amount,
        bill_no: g.bill_no ?? fm.bill_no, bill_date: g.bill_date ?? fm.bill_date, due_date: g.due_date ?? fm.due_date,
      })
      setDups([])
      setOk(`Filled in from ${f.name}. Please check every box.`)
    } catch (err) { setError((err as Error).message) } finally { setReading('') }
  }

  const save = async (e: FormEvent, anyway = false) => {
    e.preventDefault()
    if (!form || !email) return
    const amount = Number(form.amount.replace(/[,₹\s]/g, ''))
    setError(''); setOk('')
    if (!form.business) return setError('Please choose the business.')
    if (!(amount > 0)) return setError('Please enter the amount.')
    setBusy(true)
    const { error: err } = await supabase.rpc('save_entry', {
      p_email: email.id, p_business: form.business, p_kind: form.kind, p_party: form.party, p_amount: amount,
      p_bill_no: form.bill_no || null, p_bill_date: form.bill_date || null, p_due_date: form.due_date || null,
      p_note: form.note || null, p_pays: form.pays || null, p_duplicate_ok: anyway,
    })
    if (err?.message.includes('DUPLICATE')) {
      const { data } = await supabase.rpc('possible_duplicates', { p_kind: form.kind, p_party: form.party, p_bill_no: form.bill_no || null, p_amount: amount })
      setDups((data ?? []) as Dup[])
    } else if (err) setError(err.message)
    else {
      setOk(`Saved: ${ENTRY_NAMES[form.kind]}, ${form.party}, ${inr(amount)}. Add another, or mark the email done.`)
      setDups([])
      setForm({ ...form, amount: '', bill_no: '', bill_date: '', due_date: '', pays: '' })
      await load()
    }
    setBusy(false)
  }

  const status = async (s: 'new' | 'done' | 'ignored') => {
    setError('')
    const { error: err } = await supabase.rpc('set_email_status', { p_email: email!.id, p_status: s })
    if (err) return setError(err.message)
    inboxChanged()
    if (s === 'new') await load(); else nav('/inbox')
  }

  const cancel = async (en: Entry) => {
    const reason = prompt(`Cancel ${en.party}, ${inr(en.amount)}? Please give a reason:`)
    if (reason === null) return
    const { error: err } = await supabase.rpc('cancel_entry', { p_id: en.id, p_reason: reason })
    if (err) setError(err.message); else await load()
  }

  if (!email || !form) return error ? <ErrorBox>{error}</ErrorBox> : <p className="text-sm text-stone-500">Loading…</p>
  const live = entries.filter((x) => !x.cancelled_at)
  const pdfs = email.files.filter((f) => f.path && /\.pdf$/i.test(f.name))

  return (
    <div className="space-y-4">
      <Link to="/inbox" className="text-sm font-semibold text-brand">← Inbox</Link>

      {email.bank_change && (
        <div className="rounded-xl border-2 border-red-300 bg-red-50 p-4 text-red-900">
          <b>This email may say a vendor’s bank details have changed.</b> Before paying, call the vendor on a number you already have and check. Fraudsters send emails like this.
        </div>
      )}

      <Card>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="amber">{KIND_NAMES[email.kind]}</Badge>
          <Badge>{email.business ? BUSINESS_NAMES[email.business] : 'Which business?'}</Badge>
          {email.status !== 'new' && <Badge tone="green">{email.status === 'done' ? 'Done' : 'Ignored'}{email.handler && ` by ${email.handler.name}`}</Badge>}
        </div>
        <h2 className="mt-2 text-lg font-bold text-stone-900">{email.subject || '(no subject)'}</h2>
        <p className="text-sm text-stone-600">{email.from_name ? `${email.from_name} <${email.from_addr}>` : email.from_addr} · {istDateTime(email.received_at)}</p>
        <a href={gmailLink(email.gmail_id)} target="_blank" rel="noopener noreferrer" className="text-xs text-brand underline">Open in Gmail</a>
        {email.files.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {email.files.map((f, i) => f.path
              ? <button key={i} type="button" onClick={() => openFile(f)} className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm hover:bg-stone-50">📎 {f.name}</button>
              : <span key={i} className="rounded-lg bg-stone-100 px-3 py-2 text-sm text-stone-600" title={f.problem}>📎 {f.name}: {f.problem}</span>)}
          </div>
        )}
        {email.body_text
          ? <pre className="mt-4 max-h-96 overflow-auto whitespace-pre-wrap rounded-lg bg-stone-50 p-3 font-sans text-sm text-stone-800">{email.body_text}</pre>
          : <p className="mt-4 text-sm text-stone-500">Text not kept (not about money). Open it in Gmail if needed.</p>}
        <p className="mt-2 text-xs text-stone-500">Bank account numbers are hidden here, apart from their last 4 digits.</p>
      </Card>

      {thread.length > 0 && (
        <Card>
          <h3 className="font-semibold text-stone-800">Same conversation</h3>
          <ul className="mt-2 space-y-1 text-sm">
            {thread.map((t) => <li key={t.id}><Link to={`/email/${t.id}`} className="text-brand underline">{istDateTime(t.received_at)} · {t.from_name || t.from_addr} · {KIND_NAMES[t.kind]}</Link></li>)}
          </ul>
        </Card>
      )}

      {live.length > 0 && (
        <Card>
          <h3 className="font-semibold text-stone-800">Recorded from this email</h3>
          <ul className="mt-2 divide-y divide-stone-100">
            {entries.map((en) => (
              <li key={en.id} className={`flex flex-wrap items-center justify-between gap-2 py-2 text-sm ${en.cancelled_at ? 'text-stone-400 line-through' : ''}`}>
                <span>{BUSINESS_NAMES[en.business]} · {ENTRY_NAMES[en.kind]} · <b>{en.party}</b> · {inr(en.amount)}{en.bill_no && ` · ${en.bill_no}`}{en.due_date && ` · due ${istDate(en.due_date)}`}</span>
                {!en.cancelled_at && <button type="button" onClick={() => cancel(en)} className="text-xs text-red-700 underline">Cancel</button>}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {email.status === 'new' ? (
        <Card>
          <h3 className="font-semibold text-stone-800">What is it?</h3>
          <p className="mb-3 text-xs text-stone-500">The boxes are the system’s guess. Check each one. One email can hold several bills: save each, then press Done.</p>
          {pdfs.length > 0 && (
            <div className="mb-4 flex flex-wrap gap-2">
              {pdfs.map((f, i) => <Button key={i} tone="plain" className="min-h-10 px-3 text-sm" disabled={!!reading} onClick={() => readPdf(f)}>{reading === f.name ? 'Reading…' : `Fill in from ${f.name}`}</Button>)}
            </div>
          )}
          <form onSubmit={(e) => save(e)} className="grid gap-4 sm:grid-cols-2">
            <Field label="Business">
              <div className="flex gap-2">
                {(['eats', 'consultancy'] as Business[]).map((b) => (
                  <button key={b} type="button" onClick={() => set('business', b)}
                    className={`min-h-12 flex-1 rounded-lg border px-3 text-sm font-semibold ${form.business === b ? 'border-brand bg-brand text-white' : 'border-stone-300 bg-white text-stone-700'}`}>
                    {BUSINESS_NAMES[b]}
                  </button>
                ))}
              </div>
            </Field>
            <Field label="This is">
              <Select value={form.kind} onChange={(e) => set('kind', e.target.value)} className="w-full">
                {(Object.keys(ENTRY_NAMES) as EntryKind[]).map((k) => <option key={k} value={k}>{ENTRY_NAMES[k]}</option>)}
              </Select>
            </Field>
            <Field label={form.kind === 'money_in' ? 'From' : 'Vendor / paid to'}>
              <Input value={form.party} onChange={(e) => set('party', e.target.value)} list="parties" required />
              <datalist id="parties">{parties.map((p) => <option key={p} value={p} />)}</datalist>
            </Field>
            <Field label="Amount (₹)" hint="The full amount on the bill, including GST">
              <Input value={form.amount} onChange={(e) => set('amount', e.target.value)} inputMode="decimal" required />
            </Field>
            <Field label="Bill number">
              <Input value={form.bill_no} onChange={(e) => set('bill_no', e.target.value)} />
            </Field>
            <Field label="Bill date">
              <Input type="date" value={form.bill_date} onChange={(e) => set('bill_date', e.target.value)} />
            </Field>
            {form.kind === 'bill' && (
              <Field label="Pay by">
                <Input type="date" value={form.due_date} onChange={(e) => set('due_date', e.target.value)} />
              </Field>
            )}
            {form.kind === 'paid' && (
              <Field label="Pays which bill?" hint={openBills.length ? undefined : 'No unpaid bills found for this name yet.'}>
                <Select value={form.pays} onChange={(e) => set('pays', e.target.value)} className="w-full">
                  <option value="">Not tied to a bill</option>
                  {openBills.map((b) => <option key={b.id} value={b.id}>{inr(b.amount)}{b.bill_no ? ` · ${b.bill_no}` : ''} · {istDate(b.bill_date ?? b.created_at)}</option>)}
                </Select>
              </Field>
            )}
            <div className="sm:col-span-2">
              <Field label="Note (optional)">
                <Input value={form.note} onChange={(e) => set('note', e.target.value)} />
              </Field>
            </div>
            <div className="space-y-3 sm:col-span-2">
              {dups.length > 0 && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                  <b>This may already be recorded:</b>
                  <ul className="my-2 list-disc pl-5">
                    {dups.map((d) => <li key={d.id}>{d.party} · {inr(d.amount)}{d.bill_no && ` · ${d.bill_no}`} · {BUSINESS_NAMES[d.business]} · {istDate(d.created_at)} ({d.why})</li>)}
                  </ul>
                  <Button tone="plain" className="min-h-10 px-3 text-sm" disabled={busy} onClick={(e) => save(e, true)}>It’s different: save anyway</Button>
                </div>
              )}
              <ErrorBox>{error}</ErrorBox>
              <OkBox>{ok}</OkBox>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
                <Button tone="plain" disabled={!live.length} onClick={() => status('done')} title={live.length ? '' : 'Save at least one entry first, or Ignore'}>Done</Button>
                <Button tone="plain" disabled={live.length > 0} onClick={() => status('ignored')}>Not about money: ignore</Button>
              </div>
            </div>
          </form>
        </Card>
      ) : (
        <div className="space-y-2">
          <ErrorBox>{error}</ErrorBox>
          <Button tone="plain" onClick={() => status('new')}>Move back to To check</Button>
        </div>
      )}
    </div>
  )
}
