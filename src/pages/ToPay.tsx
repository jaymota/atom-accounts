// Bills we owe. They are made from emails by themselves and ticked off when the payment shows up
// in the bank statement. The system never pays anyone: this is what to pay from the bank.
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Badge, Button, Card, ErrorBox } from '../components/ui'
import { useBusiness } from '../lib/business'
import { inboxChanged } from '../lib/counts'
import { inr, istDate } from '../lib/format'
import { STATE_NAMES, type Bill } from '../lib/inbox'
import { supabase } from '../lib/supabase'

const TABS = [
  { id: 'open', label: 'To pay' },
  { id: 'said', label: 'Paid, waiting for the bank' },
  { id: 'bank', label: 'Paid' },
] as const
const TONE = { open: 'amber', said: 'stone', bank: 'green', cancelled: 'stone' } as const

export default function ToPay() {
  const { business } = useBusiness()
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('open')
  const [rows, setRows] = useState<Bill[] | null>(null)
  const [error, setError] = useState('')
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })

  const load = useCallback(() => {
    if (!business) return
    supabase.from('bills').select('*').eq('business', business).eq('state', tab)
      .order(tab === 'open' ? 'due_date' : 'created_at', { ascending: tab === 'open' }).limit(500)
      .then(({ data, error: e }) => { setError(e?.message ?? ''); setRows((data ?? []) as Bill[]) })
  }, [business, tab])
  useEffect(() => { setRows(null); load() }, [load])

  async function act(fn: string, args: Record<string, unknown>) {
    setError('')
    const { error: e } = await supabase.rpc(fn, args)
    if (e) setError(e.message)
    else { load(); inboxChanged() }
  }
  const paidElsewhere = (b: Bill) => {
    const note = window.prompt(`How was ${b.party} (${inr(Number(b.amount))}) paid? e.g. "cash", "from the other account"`)
    if (note) act('bill_paid_elsewhere', { p_bill: b.id, p_note: note })
  }
  const cancel = (b: Bill) => {
    const reason = window.prompt(`Why remove the bill from ${b.party} (${inr(Number(b.amount))})? e.g. "duplicate", "not ours"`)
    if (reason) act('cancel_entry', { p_id: b.id, p_reason: reason })
  }

  const total = rows?.reduce((s, b) => s + Number(b.amount), 0) ?? 0
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-bold text-brand">To pay</h2>
        <p className="text-sm text-stone-600">Made from payment requests and bills in the accounts mailbox. Ticked off by itself when the payment shows in the bank statement.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button key={t.id} type="button" onClick={() => setTab(t.id)}
            className={`rounded-full px-4 py-2 text-sm font-semibold ${tab === t.id ? 'bg-brand text-white' : 'bg-white text-stone-700 border border-stone-300'}`}>
            {t.label}
          </button>
        ))}
      </div>
      {error && <ErrorBox>{error}</ErrorBox>}
      {!rows ? <p className="text-stone-500">Loading…</p> : rows.length === 0 ? (
        <Card><p className="text-stone-600">{tab === 'open' ? 'Nothing to pay.' : 'None yet.'}</p></Card>
      ) : (
        <>
          <p className="text-sm font-semibold text-stone-700">{rows.length} bill{rows.length === 1 ? '' : 's'} · {inr(total)}</p>
          <div className="space-y-2">
            {rows.map((b) => {
              const late = tab === 'open' && (b.due_date ?? today) < today
              return (
                <Card key={b.id}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-stone-900">{b.party}</div>
                      <div className="text-sm text-stone-600">
                        {b.bill_no && <>Bill {b.bill_no} · </>}
                        {tab === 'open' ? <span className={late ? 'font-semibold text-red-700' : ''}>due {istDate(b.due_date)}{late && ' (late)'}</span>
                          : b.state === 'bank' ? <>paid {istDate(b.paid_on)}</> : <>{b.paid_note ? `paid: ${b.paid_note}` : `email says paid ${istDate(b.paid_said_at)}`}</>}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-lg font-bold">{inr(Number(b.amount))}</div>
                      <Badge tone={TONE[b.state]}>{STATE_NAMES[b.state]}</Badge>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2 text-sm">
                    {b.email_id && <Link to={`/email/${b.email_id}`} className="rounded-lg border border-stone-300 px-3 py-2 font-semibold text-brand">See the email</Link>}
                    {b.state === 'open' && <Button tone="plain" className="!min-h-0 py-2 text-sm" onClick={() => paidElsewhere(b)}>Paid another way</Button>}
                    {b.state !== 'bank' && <Button tone="danger" className="!min-h-0 py-2 text-sm" onClick={() => cancel(b)}>Remove</Button>}
                  </div>
                </Card>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}
