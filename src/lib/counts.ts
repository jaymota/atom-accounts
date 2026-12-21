// Emails waiting to be checked, per business ("unsure" ones count for both). Refreshed every minute.
import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'
import type { Business } from './format'

export interface Counts { eats: number; consultancy: number; unsure: number; lastCheck: string | null }

export function useCounts(enabled = true) {
  const [c, setC] = useState<Counts | null>(null)
  const load = useCallback(async () => {
    const [{ data }, { data: st }] = await Promise.all([
      supabase.from('inbox_emails').select('business').eq('status', 'new').limit(2000),
      supabase.from('inbox_status').select('last_check_at').maybeSingle(),
    ])
    const rows = (data ?? []) as { business: Business | null }[]
    setC({
      eats: rows.filter((r) => r.business === 'eats').length,
      consultancy: rows.filter((r) => r.business === 'consultancy').length,
      unsure: rows.filter((r) => !r.business).length,
      lastCheck: st?.last_check_at ?? null,
    })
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
