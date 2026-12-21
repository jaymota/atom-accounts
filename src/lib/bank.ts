// Reads an HDFC NetBanking statement (.xls) and checks that it adds up, before anything is saved.

export type BankLine = { date: string; pos: number; narration: string; ref: string; out: number; in: number; balance: number }
export type Statement = {
  last4: string | null
  from: string | null
  to: string | null
  opening: number
  closing: number
  lines: BankLine[]
  /** Empty when everything adds up. Otherwise says exactly where it breaks. */
  problems: string[]
}

export const CATEGORY_NAMES: Record<string, string> = {
  customer: 'Customer payment',
  vendor: 'Vendor payment',
  expense: 'Expense',
  payout: 'Payout (Razorpay, Swiggy, Amazon…)',
  shop_sales: 'Shop / UPI sales',
  rent: 'Rent',
  salary: 'Salary',
  tax: 'Tax (GST, TDS)',
  own_transfer: 'Own transfer',
  owner: 'Owner / partner',
  refund: 'Refund',
  loan: 'Loan or deposit',
  bank_charges: 'Bank charges',
  cash: 'Cash',
  other: 'Other',
}

const DATE = /^(\d{2})\/(\d{2})\/(\d{2}|\d{4})$/
const isoDate = (s: string) => {
  const m = s.trim().match(DATE)
  if (!m) return null
  const y = m[3].length === 2 ? `20${m[3]}` : m[3]
  return `${y}-${m[2]}-${m[1]}`
}
const money = (v: unknown) => {
  if (typeof v === 'number') return v
  const s = String(v ?? '').replace(/,/g, '').trim()
  return s && /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : 0
}
const cents = (n: number) => Math.round(n * 100)
const inr = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** rows: the sheet as rows of cells, as SheetJS gives them with {header: 1}. */
export function readHdfc(rows: unknown[][]): Statement {
  const text = (r: unknown[]) => r.map((c) => String(c ?? '')).join(' | ')
  const all = rows.map(text)
  const last4 = all.join('\n').match(/Account No\s*:\s*\d*(\d{4})\b/)?.[1] ?? null
  const period = all.join('\n').match(/Statement From\s*:\s*(\d{2}\/\d{2}\/\d{4})\s*To\s*:\s*(\d{2}\/\d{2}\/\d{4})/)
  const head = rows.findIndex((r) => r.some((c) => /^\s*Narration\s*$/i.test(String(c ?? ''))) && r.some((c) => /Closing Balance/i.test(String(c ?? ''))))
  const problems: string[] = []
  if (head < 0) return { last4, from: null, to: null, opening: 0, closing: 0, lines: [], problems: ['This doesn’t look like an HDFC statement (no "Narration" column).'] }
  const cols = rows[head].map((c) => String(c ?? '').trim().toLowerCase())
  const at = (re: RegExp) => cols.findIndex((c) => re.test(c))
  const [cDate, cNar, cRef, cOut, cIn, cBal] = [at(/^date$/), at(/^narration$/), at(/ref/), at(/withdrawal/), at(/deposit/), at(/closing balance/)]

  const lines: BankLine[] = []
  for (let i = head + 1; i < rows.length; i++) {
    const r = rows[i]
    if (/STATEMENT SUMMARY/i.test(text(r))) break
    const date = isoDate(String(r[cDate] ?? ''))
    if (!date) {
      // A long narration carries on in the next row, with nothing else in it.
      const more = String(r[cNar] ?? '').trim()
      if (more && lines.length && !/^\*+$/.test(more) && !String(r[cBal] ?? '').trim()) lines[lines.length - 1].narration += ' ' + more
      continue
    }
    const prev = lines[lines.length - 1]
    // A reversal shows as a negative withdrawal (money back) or a negative deposit.
    let [out, inn] = [money(r[cOut]), money(r[cIn])]
    if (out < 0) [out, inn] = [0, inn - out]
    if (inn < 0) [out, inn] = [out - inn, 0]
    lines.push({
      date, pos: prev?.date === date ? prev.pos + 1 : 1,
      narration: String(r[cNar] ?? '').trim(), ref: String(r[cRef] ?? '').trim(),
      out, in: inn, balance: money(r[cBal]),
    })
  }

  // The bank's own summary: opening balance, debits, credits, closing balance.
  const s = rows.findIndex((r) => /Opening Balance/i.test(text(r)) && /Closing/i.test(text(r)))
  const sum = s >= 0 ? rows[s + 1]?.filter((c) => String(c ?? '').trim() !== '').map(money) ?? [] : []
  const first = lines[0]
  const opening = sum.length >= 4 ? sum[0] : first ? first.balance - first.in + first.out : 0
  const closing = sum.length >= 4 ? sum[3] : lines[lines.length - 1]?.balance ?? 0

  if (!lines.length) problems.push('No bank lines found in the file.')
  let bal = cents(opening)
  for (const l of lines) {
    if ((l.out > 0) === (l.in > 0)) { problems.push(`Line on ${l.date} (“${l.narration.slice(0, 40)}”) has no amount, or both amounts.`); break }
    bal += cents(l.in) - cents(l.out)
    if (bal !== cents(l.balance)) {
      problems.push(`Doesn’t add up at the line on ${l.date} (“${l.narration.slice(0, 40)}”): expected balance ₹${inr(bal / 100)}, statement says ₹${inr(l.balance)}.`)
      break
    }
  }
  if (!problems.length && lines.length && cents(closing) !== cents(lines[lines.length - 1].balance)) problems.push('The closing balance doesn’t match the last line.')
  return {
    last4,
    from: period ? isoDate(period[1]) : first?.date ?? null,
    to: period ? isoDate(period[2]) : lines[lines.length - 1]?.date ?? null,
    opening, closing, lines, problems,
  }
}

/**
 * Who a bank line is with, from the narration: "UPI-RAMESH TEA STALL-…" → RAMESH TEA STALL.
 * `match` is the part of the narration to remember for next time.
 */
/** How the money moved, from the start of the narration. */
export type PayMethod = 'upi' | 'transfer' | 'card' | 'cheque' | 'cash' | 'other'
export const isUpi = (narration: string) => /^\s*UPI-/i.test(narration)
export function payMethod(narration: string): PayMethod {
  const n = narration.trim().toUpperCase()
  if (isUpi(n)) return 'upi'
  if (/^(NEFT|RTGS|IMPS)\b|^FT\b|^\d{8,}[:-]|^A2AINT/.test(n)) return 'transfer'
  if (/^(CRV )?POS\b|^ME DC SI\b|^DC INTL\b/.test(n)) return 'card'
  if (/^CHQ\b|\bCHQ DEP\b/.test(n)) return 'cheque'
  if (/^(ATW|NWD|CASH)\b|CASH DEP/.test(n)) return 'cash'
  return 'other'
}

export function bankParty(narration: string): { name: string; match: string } {
  const n = narration.replace(/\s+/g, ' ').trim()
  const parts = n.split('-').map((p) => p.trim())
  // Account numbers, masked names (*****INIF, XXXXXXX8122) and IFSC codes are not names.
  const masked = (s: string) => !s || /\*|X{4,}/i.test(s) || /^[#\d\s]+$/.test(s) || /^[A-Z]{4}0[A-Z0-9]{6}$/.test(s)
  const longNumber = (s: string) => /^\d{8,}$/.test(s.replace(/\s/g, ''))
  /** "…-50200062867966 - BEAUTIFU RETAIL" — the name comes right after the account number. */
  const afterNumber = () => {
    const i = parts.findIndex((p, k) => k > 0 && longNumber(p))
    return i > 0 ? parts.slice(i + 1).find((p) => /[A-Z]{3}/i.test(p) && !masked(p)) ?? '' : ''
  }
  let name = ''
  const head = parts[0].toUpperCase()
  if (head === 'UPI') {
    const rest = parts[1]?.toUpperCase() === 'AUTOPAY' ? parts.slice(2) : parts.slice(1)
    name = masked(rest[0] ?? '') ? (rest[1] ?? '').split('@')[0] : rest[0] ?? ''
    if (masked(name) || /^\d/.test(name) && !/[A-Z]{3}/i.test(name)) return { name: 'UPI with no name', match: '' }
  }
  else if (/^(NEFT|RTGS) (CR|DR)$/.test(head)) name = (/internal ac/i.test(parts[2] ?? '') ? parts[3] ?? '' : parts[2] ?? '').replace(/\s+INT AC\b.*$/i, '')
  else if (parts[1]?.toUpperCase() === 'TPT') name = parts[3] ?? parts[2] ?? ''
  else if (head === 'IMPS') name = parts.slice(1).find((p) => !masked(p) && /[A-Z]{3}/i.test(p)) ?? ''
  else if (/(^|:)\s*FT\b|^\d{8,}:/.test(head) || /^A2AINT/.test(head)) name = afterNumber() || parts[parts.length - 1]
  else if (/^CHQ DEP\b/.test(head)) name = n.match(/CLEARING:\s*([^:]+)/i)?.[1] ?? ''
  else if (/^ME DC SI\b/.test(head)) name = n.replace(/^ME DC SI\s+[\dX*]+\s*/i, '').split(/\s{2,}|-/)[0]
  else if (/^(CRV )?POS\b/.test(head) && !/RVSL/.test(n)) name = n.replace(/^(CRV )?POS\s+[\dX*]+\s+(\d{6,}\s+\d{2}[A-Z]{3}\d{2}\s+[\d:]+\s+\S+\s+)?/i, '')
  else if (/^\w+\/\w+$/.test(n)) name = n.split('/')[1]
  if (!name || masked(name)) name = afterNumber()
  if (!name || masked(name)) name = n.replace(/[\d*#]{4,}/g, ' ').replace(/\b[A-Z]{3}\d{2}\b/g, ' ').split(/[-:]/).map((p) => p.trim()).filter(Boolean).slice(0, 2).join(' ')
  name = name.replace(/\s+/g, ' ').trim().slice(0, 60)
  // The words to remember must appear in the narration exactly as written.
  const low = n.toLowerCase()
  const words = name.toLowerCase().split(' ')
  // The longest run of words from the start that is in the narration, else the longest single word.
  const lead = words.map((_, i) => words.slice(0, words.length - i).join(' ')).find((w) => w.length >= 6 && low.includes(w))
  const match = lead ?? words.filter((w) => low.includes(w)).sort((a, b) => b.length - a.length)[0] ?? ''
  return { name, match }
}
