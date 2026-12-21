// How many problems each business has (emails the system couldn't make sense of, plus bank lines
// it couldn't sort), and when the mailbox and bank were last brought in. Refreshed every minute.
import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'
import type { Business } from './format'

export interface Counts {
  problems: Record<Business, number>
  lastCheck: string | null
}

async function problemsFor(b: Business, from: string) {
  const [emails, lines] = await Promise.all([
    supabase.from('inbox_emails').select('id', { count: 'exact', head: true }).eq('status', 'new').not('problem', 'is', null).or(`business.eq.${b},business.is.null`),
    supabase.from('bank_lines').select('id', { count: 'exact', head: true }).eq('business', b).is('category', null).gte('txn_date', from),
  ])
  return (emails.count ?? 0) + (lines.count ?? 0)
}

export function useCounts(enabled = true) {
  const [c, setC] = useState<Counts | null>(null)
  const load = useCallback(async () => {
    const [{ data: info }, { data: st }] = await Promise.all([
      supabase.from('business_info').select('business, track_from'),
      supabase.from('inbox_status').select('last_check_at').maybeSingle(),
    ])
    const from = (b: Business) => (info ?? []).find((r) => r.business === b)?.track_from ?? '2026-12-01'
    const [eats, consultancy] = await Promise.all([problemsFor('eats', from('eats')), problemsFor('consultancy', from('consultancy'))])
    setC({ problems: { eats, consultancy }, lastCheck: st?.last_check_at ?? null })
  }, [])
  useEffect(() => {
    if (!enabled) return
    load()
    const t = window.setInterval(load, 60_000)
    window.addEventListener('focus', load)
    window.addEventListener('inbox-changed', load)
    return () => { window.clearInterval(t); window.removeEventListener('focus', load); window.removeEventListener('inbox-changed', load) }
  }, [enabled, load])
  return c
}

/** Tell the menu badges something changed. */
export const inboxChanged = () => window.dispatchEvent(new Event('inbox-changed'))
