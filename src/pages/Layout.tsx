import { NavLink, Outlet } from 'react-router-dom'
import { Logo } from '../components/ui'
import { useAuth } from '../lib/auth'
import { useBusiness } from '../lib/business'
import { useCounts } from '../lib/counts'
import { mayOpen } from '../lib/access'
import { BUSINESS_NAMES, ROLE_NAMES, canMoney } from '../lib/format'

const LINKS = [
  { to: '/', label: 'Home', end: true },
  { to: '/problems', label: 'Problems', badge: true },
  { to: '/to-pay', label: 'To pay' },
  { to: '/bank', label: 'Bank' },
  { to: '/upload', label: 'Friday upload' },
  { to: '/inbox', label: 'Emails' },
  { to: '/claims', label: 'Expense claims' },
  { to: '/logins', label: 'Logins' },
  { to: '/activity', label: 'Activity' },
  { to: '/my-pin', label: 'My PIN' },
]

export default function Layout() {
  const { me, signOut } = useAuth()
  const { business, choose } = useBusiness()
  const counts = useCounts(canMoney(me?.role))
  const toCheck = counts && business ? counts.problems[business] : 0
  return (
    <div className="min-h-screen bg-soft">
      <header className="sticky top-0 z-10 border-b border-brand/15 bg-soft print:hidden">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            {business && <Logo business={business} className="h-10 shrink-0" />}
            <div className="min-w-0">
              <div className="font-bold text-brand">{business ? `${BUSINESS_NAMES[business]} · Accounts` : 'Atom Accounts'}</div>
              <div className="truncate text-xs text-stone-600">{me?.name} · {me && ROLE_NAMES[me.role]}</div>
            </div>
          </div>
          <div className="flex shrink-0 gap-2">
            {business && (
              <button type="button" onClick={() => choose(null)} className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-semibold text-brand hover:bg-stone-50">
                Switch
              </button>
            )}
            <button type="button" onClick={() => signOut('You have logged out.')} className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-semibold text-stone-700 hover:bg-stone-50">
              Log out
            </button>
          </div>
        </div>
        <nav className="mx-auto flex max-w-5xl gap-1 overflow-x-auto px-2">
          {LINKS.filter((l) => mayOpen(l.to, me?.role)).map((l) => (
            <NavLink key={l.to} to={l.to} end={l.end}
              className={({ isActive }) => `whitespace-nowrap border-b-2 px-3 py-3 text-sm font-semibold ${isActive ? 'border-brand text-brand' : 'border-transparent text-stone-600 hover:text-stone-900'}`}>
              {l.label}
              {l.badge && toCheck > 0 && <span className="ml-1.5 rounded-full bg-brand px-1.5 py-0.5 text-xs text-white">{toCheck}</span>}
            </NavLink>
          ))}
        </nav>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6">
        <Outlet />
      </main>
    </div>
  )
}
