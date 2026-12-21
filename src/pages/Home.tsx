// Where we stand, in four numbers. Every number says the date it's correct up to.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Card } from '../components/ui'
import { useBusiness } from '../lib/business'
import { useCounts } from '../lib/counts'
import { BUSINESS_NAMES, ago, inr, istDate } from '../lib/format'
import type { Bill } from '../lib/inbox'
import { supabase } from '../lib/supabase'

function Tile({ title, value, note, to, warn }: { title: string; value: string; note: string; to?: string; warn?: boolean }) {
  const body = (
    <Card className={`h-full ${to ? 'transition hover:shadow-md' : 'opacity-60'} ${warn ? 'ring-2 ring-red-300' : ''}`}>
      <div className="text-sm font-semibold text-stone-600">{title}</div>
      <div className="mt-1 text-2xl font-bold text-brand sm:text-3xl">{value}</div>
      <div className="mt-1 text-xs text-stone-500">{note}</div>
    </Card>
  )
  return to ? <Link to={to}>{body}</Link> : body
}

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
const daysSince = (d: string) => Math.round((Date.parse(today()) - Date.parse(d)) / 86_400_000)

export default function Home() {
  const { business } = useBusiness()
  const c = useCounts()
  const [bank, setBank] = useState<{ balance: number; as_of: string } | null | undefined>(undefined)
  const [bills, setBills] = useState<Bill[] | null>(null)

  useEffect(() => {
    if (!business) return
    supabase.rpc('bank_balances').then(({ data }) => setBank((data ?? []).find((r: { business: string }) => r.business === business) ?? null))
    supabase.from('bills').select('*').eq('business', business).eq('state', 'open').order('due_date', { ascending: true }).limit(500)
      .then(({ data }) => setBills((data ?? []) as Bill[]))
  }, [business])

  const t = today()
  const week = new Date(Date.parse(t) + 7 * 86_400_000).toISOString().slice(0, 10)
  const owe = bills?.reduce((s, b) => s + Number(b.amount), 0) ?? 0
  const dueSoon = bills?.filter((b) => (b.due_date ?? t) <= week) ?? []
  const late = bills?.filter((b) => (b.due_date ?? t) < t) ?? []
  const problems = c && business ? c.problems[business] : 0
  const bankOld = bank ? daysSince(bank.as_of) > 8 : false
  const mailStale = !c?.lastCheck || Date.now() - Date.parse(c.lastCheck) > 2 * 3_600_000

  return (
    <div className="space-y-5">
      <h2 className="text-xl font-bold text-brand">{business && BUSINESS_NAMES[business]}</h2>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile title="In the bank" to="/bank" warn={bankOld}
          value={bank === undefined ? '…' : bank ? inr(Number(bank.balance)) : '—'}
          note={bank ? `as of ${istDate(bank.as_of)}` : 'Upload the bank statement on Friday'} />
        <Tile title="Owed to us" value="—" note="Comes next (Tally sales register)" />
        <Tile title="We owe" to="/to-pay" value={bills ? inr(owe) : '…'}
          note={bills ? `${bills.length} bill${bills.length === 1 ? '' : 's'} · ${inr(dueSoon.reduce((s, b) => s + Number(b.amount), 0))} due in 7 days` : ''} />
        <Tile title="Problems" to="/problems" warn={problems > 0} value={c ? String(problems) : '…'}
          note={problems ? 'things the system couldn’t do by itself' : 'nothing needs a person'} />
      </div>

      {(bankOld || mailStale || bank === null) && (
        <div className="space-y-1 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
          {bank === null && <p>No bank statement yet. <Link to="/upload" className="font-semibold underline">Upload it</Link>.</p>}
          {bank && bankOld && <p>Bank statement is {daysSince(bank.as_of)} days old. <Link to="/upload" className="font-semibold underline">Do the Friday upload</Link>.</p>}
          {mailStale && <p>{c?.lastCheck ? `Mailbox last checked ${ago(c.lastCheck)}. It should be every 15 minutes: something has stopped.` : 'The mailbox hasn’t been connected yet.'}</p>}
        </div>
      )}

      <Card>
        <div className="mb-2 flex items-baseline justify-between">
          <h3 className="font-bold text-stone-800">Pay this week</h3>
          {late.length > 0 && <span className="text-sm font-semibold text-red-700">{late.length} late</span>}
        </div>
        {!bills ? <p className="text-sm text-stone-500">Loading…</p> : dueSoon.length === 0 ? (
          <p className="text-sm text-stone-500">Nothing due in the next 7 days.</p>
        ) : (
          <ul className="divide-y divide-stone-100">
            {dueSoon.slice(0, 5).map((b) => (
              <li key={b.id} className="flex justify-between gap-3 py-2 text-sm">
                <span className="min-w-0 truncate">{b.party}{b.bill_no && <span className="text-stone-500"> · {b.bill_no}</span>}</span>
                <span className="shrink-0 text-right">
                  <span className="font-semibold">{inr(Number(b.amount))}</span>
                  <span className={`ml-2 text-xs ${(b.due_date ?? t) < t ? 'text-red-700' : 'text-stone-500'}`}>{istDate(b.due_date)}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
        {dueSoon.length > 5 && <Link to="/to-pay" className="mt-2 block text-sm font-semibold text-brand">See all {dueSoon.length}</Link>}
      </Card>
    </div>
  )
}
