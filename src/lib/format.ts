export type Role = 'admin' | 'accounts' | 'team'
export type Business = 'eats' | 'consultancy'

export const ROLE_NAMES: Record<Role, string> = { admin: 'Admin', accounts: 'Accounts', team: 'Team' }
export const ROLE_HELP: Record<Role, string> = {
  admin: 'Everything, including approvals and logins.',
  accounts: 'Inbox, bills, bank, follow-ups. Both businesses.',
  team: 'Adds expense claims and sees if they are paid. No money figures.',
}
export const BUSINESS_NAMES: Record<Business, string> = { eats: 'Atom Eats', consultancy: 'Atom Consultancy' }

export const isAdmin = (r: Role | undefined) => r === 'admin'
export const canMoney = (r: Role | undefined) => r === 'admin' || r === 'accounts'

/** ₹1,02,070 or ₹19,505.40 — the Indian way. */
export function inr(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—'
  const whole = Number.isInteger(n)
  return '₹' + n.toLocaleString('en-IN', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })
}

/** "18 Dec 2026" from 2026-12-18 or a timestamp, in India time. */
export function istDate(v: string | null | undefined): string {
  if (!v) return '—'
  const d = /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00+05:30`) : new Date(v)
  return d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' })
}

/** "18 Dec 2026, 6:42 pm" in India time. */
export function istDateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })
}

/** "just now", "5 min ago", "3 h ago", "2 days ago". */
export function ago(iso: string | null | undefined): string {
  if (!iso) return 'never'
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  const hrs = Math.round(mins / 60)
  if (hrs < 24) return `${hrs} h ago`
  const days = Math.round(hrs / 24)
  return `${days} day${days === 1 ? '' : 's'} ago`
}
