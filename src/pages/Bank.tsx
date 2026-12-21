// Every bank line and what it is, plus the remembered rules that sort them.
import { useCallback, useEffect, useState } from 'react'
import { Badge, Button, Card, ErrorBox, Input, Select, UpiTag } from '../components/ui'
import { useBusiness } from '../lib/business'
import { inboxChanged } from '../lib/counts'
import { inr, istDate } from '../lib/format'
import { CATEGORY_NAMES, bankParty, isUpi } from '../lib/bank'
import { supabase } from '../lib/supabase'

interface Line {
  id: string; txn_date: string; narration: string; amount_in: number; amount_out: number; balance: number
  category: string | null; party: string | null; sorted_how: string | null
}
interface Rule { id: string; business: string | null; match: string; direction: string; max_amount: number | null; category: string; party: string | null }
const HOW: Record<string, string> = { rule: 'by a rule', match: 'matched to a bill', person: 'by a person' }

export default function Bank() {
  const { business } = useBusiness()
  const [tab, setTab] = useState<'lines' | 'rules'>('lines')
  const [cat, setCat] = useState('')
  const [q, setQ] = useState('')
  const [via, setVia] = useState<'' | 'upi' | 'not_upi'>('')
  const [upiMonth, setUpiMonth] = useState<{ inN: number; inSum: number; outN: number; outSum: number; from: string } | null>(null)
  const [rows, setRows] = useState<Line[] | null>(null)
  const [rules, setRules] = useState<Rule[] | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [error, setError] = useState('')

  const load = useCallback(() => {
    if (!business) return
    if (tab === 'rules') {
      supabase.from('bank_rules').select('*').or(`business.eq.${business},business.is.null`).order('category').order('match')
        .then(({ data, error: e }) => { setError(e?.message ?? ''); setRules((data ?? []) as Rule[]) })
      return
    }
    let req = supabase.from('bank_lines').select('id, txn_date, narration, amount_in, amount_out, balance, category, party, sorted_how')
      .eq('business', business).order('txn_date', { ascending: false }).order('pos', { ascending: false }).limit(300)
    if (cat === 'none') req = req.is('category', null)
    else if (cat) req = req.eq('category', cat)
    if (via === 'upi') req = req.ilike('narration', 'UPI-%')
    else if (via === 'not_upi') req = req.not('narration', 'ilike', 'UPI-%')
    const s = q.trim().replace(/[%,()]/g, ' ')
    if (s) req = req.or(`narration.ilike.%${s}%,party.ilike.%${s}%`)
    req.then(({ data, error: e }) => {
      setError(e?.message ?? '')
      setRows(((data ?? []) as Line[]).map((l) => ({ ...l, amount_in: Number(l.amount_in), amount_out: Number(l.amount_out), balance: Number(l.balance) })))
    })
  }, [business, tab, cat, q, via])
  useEffect(() => { load() }, [load])

  // UPI totals for the month of the latest bank line.
  useEffect(() => {
    if (!business) return
    ;(async () => {
      const { data: last } = await supabase.from('bank_lines').select('txn_date').eq('business', business).order('txn_date', { ascending: false }).limit(1).maybeSingle()
      if (!last) { setUpiMonth(null); return }
      const from = `${last.txn_date.slice(0, 7)}-01`
      const { data } = await supabase.from('bank_lines').select('amount_in, amount_out').eq('business', business).ilike('narration', 'UPI-%').gte('txn_date', from).limit(5000)
      const t = { inN: 0, inSum: 0, outN: 0, outSum: 0, from }
      for (const r of data ?? []) { const i = Number(r.amount_in), o = Number(r.amount_out); if (i) { t.inN++; t.inSum += i } else { t.outN++; t.outSum += o } }
      setUpiMonth(t)
    })()
  }, [business, rows])

  return (
    <div className="space-y-4">
      <h2 className="text-xl font-bold text-brand">Bank</h2>
      <div className="flex gap-2">
        {(['lines', 'rules'] as const).map((t) => (
          <button key={t} type="button" onClick={() => setTab(t)}
            className={`rounded-full px-4 py-2 text-sm font-semibold ${tab === t ? 'bg-brand text-white' : 'border border-stone-300 bg-white text-stone-700'}`}>
            {t === 'lines' ? 'Bank lines' : 'Remembered rules'}
          </button>
        ))}
      </div>
      {error && <ErrorBox>{error}</ErrorBox>}

      {tab === 'lines' && (
        <>
          {upiMonth && (upiMonth.inN + upiMonth.outN > 0) && (
            <button type="button" onClick={() => setVia(via === 'upi' ? '' : 'upi')}
              className={`w-full rounded-2xl border-2 p-3 text-left ${via === 'upi' ? 'border-sky-600 bg-sky-100' : 'border-sky-300 bg-sky-50'}`}>
              <div className="text-sm font-bold text-sky-900"><UpiTag />UPI since {istDate(upiMonth.from)}</div>
              <div className="mt-1 text-sm text-sky-900">
                In <b>{inr(upiMonth.inSum)}</b> ({upiMonth.inN}) · Out <b>{inr(upiMonth.outSum)}</b> ({upiMonth.outN})
                <span className="ml-2 text-xs underline">{via === 'upi' ? 'Show all lines' : 'Show only UPI'}</span>
              </div>
            </button>
          )}
          <div className="grid gap-2 sm:grid-cols-3">
            <Select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Show">
              <option value="">All lines</option>
              <option value="none">Not sorted yet</option>
              {Object.entries(CATEGORY_NAMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
            <Select value={via} onChange={(e) => setVia(e.target.value as typeof via)} aria-label="Paid by">
              <option value="">UPI and everything else</option>
              <option value="upi">Only UPI</option>
              <option value="not_upi">Everything except UPI</option>
            </Select>
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or narration" aria-label="Search" />
          </div>
          {!rows ? <p className="text-stone-500">Loading…</p> : rows.length === 0 ? <Card><p className="text-stone-600">No lines.</p></Card> : (
            <Card className="!p-0">
              <ul className="divide-y divide-stone-100">
                {rows.map((l) => (
                  <li key={l.id} className={`px-4 py-3 ${isUpi(l.narration) ? 'border-l-4 border-sky-400 bg-sky-50/60' : ''}`}>
                    <div className="flex justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold">{isUpi(l.narration) && <UpiTag />}{l.party ?? bankParty(l.narration).name}</div>
                        <div className="truncate text-xs text-stone-500" title={l.narration}>{istDate(l.txn_date)} · {l.narration}</div>
                      </div>
                      <div className="shrink-0 text-right">
                        <div className={`font-semibold ${l.amount_in ? 'text-green-700' : 'text-stone-900'}`}>{l.amount_in ? '+' : '−'}{inr(l.amount_in || l.amount_out)}</div>
                        <div className="text-xs text-stone-400">bal {inr(l.balance)}</div>
                      </div>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      {l.category ? <Badge tone="green">{CATEGORY_NAMES[l.category]}</Badge> : <Badge tone="amber">Not sorted</Badge>}
                      {l.sorted_how && <span className="text-xs text-stone-400">{HOW[l.sorted_how]}</span>}
                      {l.sorted_how !== 'match' && (
                        <button type="button" className="text-xs font-semibold text-brand underline" onClick={() => setEditing(editing === l.id ? null : l.id)}>Change</button>
                      )}
                    </div>
                    {editing === l.id && <LineEdit line={l} onDone={() => { setEditing(null); load(); inboxChanged() }} onError={setError} />}
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {rows?.length === 300 && <p className="text-xs text-stone-500">Showing the latest 300. Search or filter to find older lines.</p>}
        </>
      )}

      {tab === 'rules' && (
        !rules ? <p className="text-stone-500">Loading…</p> : (
          <Card className="!p-0">
            <ul className="divide-y divide-stone-100">
              {rules.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                  <span className="min-w-0">
                    Bank line has “<b>{r.match}</b>”{r.direction !== 'any' && <> ({r.direction === 'in' ? 'money in' : 'money out'}{r.max_amount ? `, up to ${inr(Number(r.max_amount))}` : ''})</>}
                    {' → '}{CATEGORY_NAMES[r.category]}{r.party && `: ${r.party}`}
                    {!r.business && <span className="text-xs text-stone-400"> · both businesses</span>}
                  </span>
                  <button type="button" className="shrink-0 text-xs font-semibold text-red-700 underline" onClick={async () => {
                    if (!window.confirm(`Delete the rule “${r.match}”? Lines already sorted stay as they are.`)) return
                    const { error: e } = await supabase.rpc('delete_rule', { p_id: r.id })
                    if (e) setError(e.message); else load()
                  }}>Delete</button>
                </li>
              ))}
            </ul>
          </Card>
        )
      )}
    </div>
  )
}

function LineEdit({ line, onDone, onError }: { line: Line; onDone: () => void; onError: (m: string) => void }) {
  const p = bankParty(line.narration)
  const [cat, setCat] = useState(line.category ?? (line.amount_in ? 'customer' : 'vendor'))
  const [party, setParty] = useState(line.party ?? p.name)
  const [remember, setRemember] = useState(false)
  return (
    <div className="mt-2 space-y-2 rounded-lg bg-stone-50 p-3">
      <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
        <Select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="What is it">
          {Object.entries(CATEGORY_NAMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        <Input value={party} onChange={(e) => setParty(e.target.value)} aria-label="Name" />
        <Button onClick={async () => {
          const { error } = await supabase.rpc('sort_lines', { p_lines: [line.id], p_category: cat, p_party: party, p_remember: remember ? p.match : null })
          if (error) onError(error.message); else onDone()
        }}>Save</Button>
      </div>
      {p.match.length >= 3 && (
        <label className="flex items-center gap-2 text-sm text-stone-700">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="h-4 w-4" />
          Also remember: lines with “{p.match}” are always this
        </label>
      )}
    </div>
  )
}
