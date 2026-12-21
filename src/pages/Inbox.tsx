// Emails from the accounts@ mailbox for this business, plus the ones that could be for either.
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Badge, Card } from '../components/ui'
import { useBusiness } from '../lib/business'
import { useCounts } from '../lib/counts'
import { ago, inr, istDateTime } from '../lib/format'
import { EMAIL_COLUMNS, KIND_NAMES, type Email } from '../lib/inbox'
import { supabase } from '../lib/supabase'

const TABS = [
  { id: 'new', label: 'To check' },
  { id: 'done', label: 'Done' },
  { id: 'ignored', label: 'Ignored' },
] as const

export default function Inbox() {
  const { business } = useBusiness()
  const [params, setParams] = useSearchParams()
  const tab = (params.get('tab') ?? 'new') as (typeof TABS)[number]['id']
  const [q, setQ] = useState('')
  const [rows, setRows] = useState<Email[] | null>(null)
  const [error, setError] = useState('')
  const counts = useCounts()

  useEffect(() => {
    if (!business) return
    setRows(null)
    let req = supabase.from('inbox_emails').select(EMAIL_COLUMNS).eq('status', tab).or(`business.eq.${business},business.is.null`)
      .order('received_at', { ascending: tab === 'new' }).limit(300)
    const s = q.trim().replace(/[%,()]/g, ' ')
    if (s) req = req.or(`subject.ilike.%${s}%,from_addr.ilike.%${s}%,from_name.ilike.%${s}%`)
    req.then(({ data, error: e }) => { setError(e?.message ?? ''); setRows((data ?? []) as unknown as Email[]) })
  }, [business, tab, q])

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-xl font-bold text-brand">Inbox</h2>
          <p className="text-xs text-stone-500">accounts@atomconsulting.in · {counts?.lastCheck ? `checked ${ago(counts.lastCheck)}` : 'not connected yet'}</p>
        </div>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search subject or sender"
          className="min-h-10 w-full rounded-lg border border-stone-300 bg-white px-3 text-sm sm:w-64" />
      </div>
      <div className="flex gap-1 overflow-x-auto rounded-lg border border-stone-300 bg-white p-1 text-sm font-semibold">
        {TABS.map((t) => (
          <button key={t.id} type="button" onClick={() => setParams({ tab: t.id })}
            className={`whitespace-nowrap rounded-md px-3 py-1.5 ${tab === t.id ? 'bg-brand text-white' : 'text-stone-600'}`}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'ignored' && <p className="text-xs text-stone-500">Emails that aren’t about money are kept here as one line only, without their text or files.</p>}
      {error && <p className="text-sm text-red-700">{error}</p>}
      {rows === null ? <p className="text-sm text-stone-500">Loading…</p> : !rows.length ? (
        <Card><p className="text-sm text-stone-500">{tab === 'new' ? 'Nothing to check. 🎉' : 'Nothing here.'}</p></Card>
      ) : (
        <Card className="p-0 sm:p-0">
          <ul className="divide-y divide-stone-100">
            {rows.map((e) => (
              <li key={e.id}>
                <Link to={`/email/${e.id}`} className="block px-4 py-3 hover:bg-stone-50">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={e.kind === 'paid' ? 'green' : e.kind === 'other' ? 'stone' : 'amber'}>{KIND_NAMES[e.kind]}</Badge>
                    {!e.business && <Badge>Which business?</Badge>}
                    {e.bank_change && <Badge tone="red">Bank details changed?</Badge>}
                    {e.guess.amount != null && <span className="font-semibold text-stone-900">{inr(e.guess.amount)}</span>}
                    {e.guess.vendor && <span className="text-sm text-stone-700">{e.guess.vendor}</span>}
                  </div>
                  <div className="mt-1 truncate text-sm font-semibold text-stone-800">{e.subject || '(no subject)'}</div>
                  <div className="text-xs text-stone-500">
                    {e.from_name || e.from_addr} · {istDateTime(e.received_at)}
                    {e.files.length > 0 && ` · ${e.files.length} file${e.files.length === 1 ? '' : 's'}`}
                    {e.status !== 'new' && e.handler && ` · ${e.status === 'done' ? 'done' : 'ignored'} by ${e.handler.name}`}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  )
}
