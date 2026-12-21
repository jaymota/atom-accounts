// The four tiles. Only "To sort out" is live in Phase 1; the others say when they arrive.
import { Link } from 'react-router-dom'
import { Card } from '../components/ui'
import { useBusiness } from '../lib/business'
import { useCounts } from '../lib/counts'
import { BUSINESS_NAMES, ago } from '../lib/format'

function Tile({ title, value, note, to }: { title: string; value: string; note: string; to?: string }) {
  const body = (
    <Card className={`h-full ${to ? 'transition hover:shadow-md' : 'opacity-60'}`}>
      <div className="text-sm font-semibold text-stone-600">{title}</div>
      <div className="mt-1 text-3xl font-bold text-brand">{value}</div>
      <div className="mt-1 text-xs text-stone-500">{note}</div>
    </Card>
  )
  return to ? <Link to={to}>{body}</Link> : body
}

export default function Home() {
  const { business } = useBusiness()
  const c = useCounts()
  const n = c && business ? c[business] + c.unsure : 0
  const stale = !c?.lastCheck || Date.now() - Date.parse(c.lastCheck) > 2 * 3_600_000
  return (
    <div className="space-y-5">
      <h2 className="text-xl font-bold text-brand">{business && BUSINESS_NAMES[business]}</h2>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile title="In the bank" value="—" note="Comes with the Friday upload (Phase 2)" />
        <Tile title="Owed to us" value="—" note="Comes with the Friday upload (Phase 2)" />
        <Tile title="We owe" value="—" note="Comes in Phase 3" />
        <Tile title="To sort out" value={c ? String(n) : '…'} note={`email${n === 1 ? '' : 's'} to check`} to="/inbox" />
      </div>
      {c && (
        <p className={`rounded-lg px-3 py-2 text-sm ${stale ? 'bg-red-50 text-red-800' : 'bg-white text-stone-600'}`}>
          {c.lastCheck ? `Mailbox last checked ${ago(c.lastCheck)}.` : 'The mailbox hasn’t been connected yet.'}
          {c.lastCheck && stale && ' It should be every 15 minutes: something has stopped.'}
        </p>
      )}
    </div>
  )
}
