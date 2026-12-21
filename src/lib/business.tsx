// Which business is open. Kept for this browser tab only, so two tabs can show one business each.
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Business } from './format'

const KEY = 'accounts-business'
const Ctx = createContext<{ business: Business | null; choose: (b: Business | null) => void } | null>(null)

export function BusinessProvider({ children }: { children: ReactNode }) {
  const [business, setBusiness] = useState<Business | null>(() => {
    try { const v = sessionStorage.getItem(KEY); return v === 'eats' || v === 'consultancy' ? v : null } catch { return null }
  })
  useEffect(() => {
    if (business) document.documentElement.dataset.business = business
    else delete document.documentElement.dataset.business
    try { if (business) sessionStorage.setItem(KEY, business); else sessionStorage.removeItem(KEY) } catch { /* private mode */ }
  }, [business])
  return <Ctx.Provider value={{ business, choose: setBusiness }}>{children}</Ctx.Provider>
}

export function useBusiness() {
  const v = useContext(Ctx)
  if (!v) throw new Error('useBusiness outside BusinessProvider')
  return v
}
