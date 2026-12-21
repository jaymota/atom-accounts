import { Card, Logo } from '../components/ui'
import { useAuth } from '../lib/auth'
import { useBusiness } from '../lib/business'
import { useCounts } from '../lib/counts'
import { BUSINESS_NAMES, type Business } from '../lib/format'

export default function ChooseBusiness() {
  const { me, signOut } = useAuth()
  const { choose } = useBusiness()
  const counts = useCounts()
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center px-4 py-10">
      <h1 className="text-center text-2xl font-bold text-stone-800">Atom Accounts</h1>
      <p className="mb-6 mt-1 text-center text-sm text-stone-600">Hello {me?.name}. Which business?</p>
      <div className="grid gap-4 sm:grid-cols-2">
        {(['eats', 'consultancy'] as Business[]).map((b) => {
          const n = counts ? counts[b] : 0
          return (
            <button key={b} type="button" onClick={() => choose(b)} className="text-left">
              <Card className={`h-full border-2 transition hover:shadow-md ${b === 'eats' ? 'hover:border-[#324298]' : 'hover:border-[#1f8a84]'}`}>
                <div className="flex h-24 items-center justify-center"><Logo business={b} className="h-20" /></div>
                <div className={`mt-3 text-center text-lg font-bold ${b === 'eats' ? 'text-[#324298]' : 'text-[#1f8a84]'}`}>{BUSINESS_NAMES[b]}</div>
                <div className="mt-1 min-h-5 text-center text-sm text-stone-600">{n > 0 && `${n} email${n === 1 ? '' : 's'} to check`}</div>
              </Card>
            </button>
          )
        })}
      </div>
      {counts && counts.unsure > 0 && (
        <p className="mt-4 text-center text-sm text-stone-600">{counts.unsure} more email{counts.unsure === 1 ? '' : 's'} could be for either. They show in both.</p>
      )}
      <button type="button" onClick={() => signOut('You have logged out.')} className="mx-auto mt-8 py-2 text-sm text-stone-600 underline">Log out</button>
    </main>
  )
}
