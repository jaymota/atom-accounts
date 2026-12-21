// Which login opens which page. The database enforces the same limits, so a hidden page
// shows nothing even if someone types its address.
import type { Role } from './format'

const MONEY: Role[] = ['admin', 'accounts']
const ALL: Role[] = ['admin', 'accounts', 'team']

export const PAGE_ROLES: Record<string, Role[]> = {
  '/': MONEY,
  '/problems': MONEY,
  '/to-pay': MONEY,
  '/bank': MONEY,
  '/upload': MONEY,
  '/inbox': MONEY,
  '/email/:id': MONEY,
  '/claims': ['team'],
  '/logins': ['admin'],
  '/activity': MONEY,
  '/my-pin': ALL,
}

export const mayOpen = (path: string, role?: Role) => (PAGE_ROLES[path] ?? MONEY).includes(role as Role)
export const homeFor = (role?: Role) => (role === 'team' ? '/claims' : '/')
