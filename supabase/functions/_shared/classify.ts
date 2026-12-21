// Reads emails and bills with simple rules (no AI). Everything here is only a guess that a person checks.
// Shared by the server, the website and the tests. No Deno or browser imports.

export type Business = 'eats' | 'consultancy'
export type EmailKind = 'request' | 'bill' | 'paid' | 'expense' | 'money_in' | 'other'
export interface Guess { vendor?: string; amount?: number; bill_no?: string; bill_date?: string; due_date?: string; project?: string }
export interface Gstins { eats?: string | null; consultancy?: string | null }

/** Hides bank account numbers, keeping the last 4 digits. */
export function hideAccounts(text: string): string {
  return text.replace(
    /((?:a\s*\/?\s*c|acc(?:oun)?t)\.?\s*(?:no|num(?:ber)?|#)?\s*\.?\s*[:\-–]*\s*)((?:\d[ -]?){8,17}\d)/gi,
    (_m, label: string, num: string) => `${label}••••${num.replace(/\D/g, '').slice(-4)}`,
  )
}

/** The new part of an email: cuts off the quoted reply below it. Forwarded text is kept. */
export function newPart(body: string): string {
  const b = body.replace(/\r/g, '')
  const cut = b.search(/^[ \t]*On [\s\S]{5,200}?wrote:[ \t]*$/m)
  const top = (cut >= 0 ? b.slice(0, cut) : b).split('\n').filter((l) => !/^\s*>/.test(l)).join('\n').trim()
  return top || b.trim()
}

/** Leaves out the sign-off, which names both businesses and would confuse the guess. */
function withoutSignature(text: string): string {
  const cut = text.search(/^\s*(thanks|thank you|regards|best regards|warm regards|thanks\s*(&|and)\s*regards)\b[\s,.!]*/im)
  return cut > 0 ? text.slice(0, cut) : text
}

const num = (s: string) => Number(s.replace(/,/g, ''))
const MONEY = String.raw`(?:(?:₹|rs\.?|inr)\s*[:.]?\s*)?(\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)`

export function findAmount(text: string): number | undefined {
  const labelled = new RegExp(String.raw`(?:total\s*amount|grand\s*total|amount\s*(?:to\s*be\s*paid|payable|due)|net\s*payable|total\s*(?:due|payable)|invoice\s*value|total|amount)\s*(?:\(.{0,12}\))?\s*(?:of|is)?\s*[:\-–]*\s*${MONEY}`, 'gi')
  for (const m of text.matchAll(labelled)) { const n = num(m[1]); if (n > 0) return n }
  const symbol = [...text.matchAll(/(?:₹|\brs\.?|\binr)\s*[:.]?\s*(\d[\d,]*(?:\.\d{1,2})?)/gi)].map((m) => num(m[1])).filter((n) => n > 0)
  return symbol.length === 1 ? symbol[0] : undefined
}

export function findBusiness(subject: string, body: string, gstins: Gstins = {}): Business | null {
  // "Company: Atom Eats" or "Business: Consultancy" on a line of its own says it outright.
  const explicit = body.match(/^\s*(?:company|business)(?:'s)?(?:\s*name)?\s*[:\-–]\s*(.+)$/im)?.[1] ?? ''
  const said = /\b(eats|foods)\b/i.test(explicit) === /\bconsult/i.test(explicit) ? null : /\bconsult/i.test(explicit) ? 'consultancy' : 'eats'
  if (said) return said
  const of = (t: string): Business | null => {
    const e = /atom\s*(eats|foods)/i.test(t), c = /atom\s*consult(ancy|ing\b)(?!\.in)/i.test(t)
    return e === c ? null : e ? 'eats' : 'consultancy'
  }
  const byGst = (t: string): Business | null => {
    const e = !!gstins.eats && t.includes(gstins.eats), c = !!gstins.consultancy && t.includes(gstins.consultancy)
    return e === c ? null : e ? 'eats' : 'consultancy'
  }
  const main = withoutSignature(body)
  return of(explicit) ?? byGst(body) ?? of(subject) ?? of(main)
}

const PAID = [
  /\b(payment|amount|advance|balance)\b[^.\n]{0,40}\b(has been|have been|was|is|been)\s+(made|done|processed|transferred|released|paid|completed|credited)\b/i,
  /\b(made|done|completed|processed|released|transferred)\s+the\s+payment\b/i,
  /\bpayment\s+(done|made|completed|processed|advice|ss|screenshot|receipt|confirmation)\b/i,
  /\bpaid\s+(to|via|by|through|on)\b/i,
  /\bUTR\b/,
]
/** "Once the payment is processed, please share…" is a request, not a payment. */
const NOT_YET = /\b(once|after|when|if|until|before|please|kindly|request(ing|ed)?|could you|can you|not|pending|yet)\b/i

export function findKind(subject: string, body: string, fileNames: string[] = []): EmailKind {
  const top = withoutSignature(newPart(body)).replace(/please find/gi, 'find')
  const subj = subject.replace(/^\s*((re|fwd?|fw)\s*:\s*)+/i, '')
  const reply = /^\s*re\s*:/i.test(subject)
  const sentences = `${reply ? '' : subj}\n${top}`.split(/[\n!?]|\.(?=\s|$)/)
  // Bank and marketplace emails say what they are in the subject.
  if (/\bpayments?\s*\||\b(payouts?|settlement|remittance|credit (intimation|advice|alert)|credited)\b/i.test(subj)) return 'money_in'
  if (/\b(transaction receipt|e-?payment|debit (advice|intimation|alert)|payment advice)\b/i.test(subj)) return 'paid'
  // Adverts and newsletters, not about a deal of ours.
  if (!reply && !fileNames.length && /\bunsubscribe\b/i.test(body) && !/\b(re|fwd?)\s*:/i.test(subject)) return 'other'
  if (sentences.some((s) => !NOT_YET.test(s) && PAID.some((p) => p.test(s)))) return 'paid'
  const all = `${subj}\n${top}`
  if (/\b(payout|settlement|remittance)\b/i.test(all)) return 'money_in'
  if (/\brequest(ing)?\b[^.\n]{0,40}\bpayment\b|\bpayment\s+request\b|\b(please|kindly)\s+(pay|process|release|clear|make)\b|\bpayment\b[^.\n]{0,30}\b(due|pending|overdue|outstanding)\b/i.test(all)) return 'request'
  // Bank details or an IFSC code in a new email: someone wants us to pay.
  if (!reply && /\b(ifsc|ifs code|bank details|account number|a\/c\s*no)\b/i.test(top)) return 'request'
  // Tax summaries from the accountant are information, not a bill to pay.
  if (/\bgstr[\s-]*\d|\btds\s+(working|summary)\b/i.test(subj)) return 'other'
  if (/\breimburs|\bexpense(s)?\s+(claim|sheet|report)\b/i.test(all)) return 'expense'
  if (/\b(invoice|proforma|bill|quotation|debit note|credit note)\b/i.test(`${all} ${fileNames.join(' ').replace(/[_-]/g, ' ')}`)) return 'bill'
  return 'other'
}

const CHANGED_BANK = /\b(new|chang\w*|updat\w*|revis\w*|different)\b[^.\n]{0,40}\b(bank|account)\s*(details?|number|no\b|a\/c)?|\b(bank|account)\s*(details?|number)?\b[^.\n]{0,40}\b(has|have|been|is|are)\s+(changed|updated|revised)\b/i
export const bankChanged = (subject: string, body: string) =>
  `${subject}\n${newPart(body)}`.split(/[\n!?]|\.(?=\s|$)/).some((s) => CHANGED_BANK.test(s) && /\b(bank|account|a\/c)\b/i.test(s) && !/\baccounts?\s*(team|department|manager)\b/i.test(s))

const line = (text: string, label: string) =>
  text.match(new RegExp(String.raw`^[ \t]*(?:${label})[ \t]*[:\-–][ \t]*(\S.*?)[ \t]*$`, 'im'))?.[1]

const OURS = /atom\s*(eats|foods|consult)/i

/** "Urgent: Payment Request for Royal Courier Pvt. Ltd" → "Royal Courier Pvt. Ltd". */
export function subjectVendor(subject: string): string | undefined {
  const s = subject.replace(/^\s*((re|fwd?|fw)\s*:\s*)+/i, '').replace(/^\s*(urgent|important)\s*[:\-–]?\s*/i, '')
  const m = s.match(/(?:payment\s+request|request(?:ing)?\s+(?:for\s+)?(?:the\s+)?payment|tax\s+invoice|invoice)(?:\s+(for|from|of|to))?\s*[:\-–]?\s+(.+)$/i)
  if (!m) return undefined
  const v = m[2].split(/\s+[-–(]\s*|\s+for\s+(?:the\s+)?(?:project|month)\b|\s*\/\//i)[0]
    .replace(/\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\W*\d{0,4}$/i, '').replace(/[\s.,:;-]+$/, '').trim()
  if (v.length < 3 || OURS.test(v) || !/[A-Za-z]{3}/.test(v) || /^\W*(\d|#)|:-|soft copy/i.test(v) || !/[A-Z]/.test(v[0])) return undefined
  // "… for Butter Flavour" names the goods, not the vendor, unless it looks like a company.
  if (/^for$/i.test(m[1] ?? '') && !/\b(pvt|private|ltd|limited|llp|industries|enterprises?|corporation|traders|co\.?)\b/i.test(v) && !/^[A-Z0-9 &.]+$/.test(v)) return undefined
  return v.slice(0, 120)
}

export function guessEmail(subject: string, body: string): Guess {
  const top = newPart(body)
  const names = [
    line(top, "paid to|vendor(?:'s)?(?: name)?|beneficiary(?: name)?|supplier(?: name)?"),
    line(top, "account holder(?:'s)?(?: name)?|a\\/c holder(?: name)?"),
    line(top, "company(?:'s)? name"),
    line(top, 'name'),
    top.match(/\b(?:by|from|to)\s+([A-Z][\w&.'’ ]{2,60}?(?:Pvt\.?\s*Ltd|Private Limited|LLP|Ltd|Limited|Enterprises|Corporation|Traders)\b\.?)/)?.[1],
    subjectVendor(subject),
  ]
  const vendor = names.map((n) => n?.trim()).find((n) => n && n.length > 2 && !OURS.test(n))
  const due = line(top, 'due(?: date)?|pay(?:ment)? by')
  return clean({
    vendor, amount: findAmount(withoutSignature(top)), project: line(top, 'project(?: name)?'),
    bill_no: findBillNo(subject) ?? findBillNo(withoutSignature(top)), due_date: due ? readDate(due) : undefined,
  })
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
/** Day first, as on Indian bills: 24-10-2025, 1-Oct-26, 8 Sep 2026. Returns 2025-10-24. */
export function readDate(s: string): string | undefined {
  const m = s.match(/\b(\d{1,2})[\s./-]+(\d{1,2}|[A-Za-z]{3,9})[\s.,/-]+(\d{4}|\d{2})\b/)
  if (!m) return undefined
  const d = Number(m[1]), y = Number(m[3].length === 2 ? `20${m[3]}` : m[3])
  const mo = /^\d/.test(m[2]) ? Number(m[2]) : MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1
  const ok = new Date(Date.UTC(y, mo - 1, d))
  if (mo < 1 || ok.getUTCMonth() !== mo - 1 || ok.getUTCDate() !== d || y < 2015 || y > 2100) return undefined
  return ok.toISOString().slice(0, 10)
}

export function findBillNo(text: string): string | undefined {
  const m = text.match(/\b(?:(?:tax\s+)?invoice|bill|proforma(?:\s+invoice)?)\s*(?:no|number|#)\s*\.?\s*[:\-–]*\s*([A-Za-z0-9][\w/:-]{1,30})/i)?.[1]
  return m && /\d/.test(m) ? m : undefined
}

/** Reads the text of a bill PDF. */
export function readBill(text: string, gstins: Gstins = {}): Guess & { business?: Business; vendor_gstin?: string } {
  const all = [...new Set(text.match(/\b\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]\b/g) ?? [])]
  const own = [gstins.eats, gstins.consultancy].filter(Boolean)
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean)
  const company = /\b(pvt|private|ltd|limited|llp|corporation|enterprises|traders|industries|agency)\b/i
  const vendor = lines.slice(0, 80).find((l) => company.test(l) && !OURS.test(l) && l.length < 80 && !/bank|^e-?mail/i.test(l))
    ?.replace(/^(for|from|m\/s)\.?\s*:?\s*/i, '').replace(/\s+(tax\s+)?invoice\b.*$/i, '').replace(/[,\s]+$/, '')
  const dateLine = text.match(/\b(?:invoice\s*date|bill\s*date|dated|date)\s*[:\-–]*\s*([^\n]{6,30}|\n[^\n]{6,20})/gi)?.map((s) => readDate(s)).find(Boolean)
  const due = text.match(/\bdue\s*(?:date|on|by)\s*[:\-–]*\s*([^\n]{6,30})/i)?.[1]
  // Tally bills: an "Invoice No.  Dated" heading, with the number and date a line or two below it.
  const tally = text.match(/invoice\s*no\.?\s+dated[\s\S]{0,250}?\b([A-Z0-9][\w/-]*\d[\w/-]*)\s+(\d{1,2}-[A-Za-z]{3}-\d{2,4})\b/i)
  // Tally also prints the bill's total alone on a line starting with ₹ (other ₹ lines can be just the GST).
  const rupeeLines = [...text.matchAll(/^\s*₹\s*(\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)\s*$/gm)].map((m) => num(m[1]))
  // The bill's total is the biggest of those and of the figures on "total" lines.
  const totals = [...text.matchAll(/\b(?:grand\s+total|total)\b[^\n]{0,60}/gi)]
    .flatMap((m) => [...m[0].matchAll(/(?<![\d.,])(\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?|\d{3,}(?:\.\d{1,2})?|\d+\.\d{1,2})(?![\d.]|\s*%|\s*(?:kg|g|gm|ltr|l|pcs|nos|units?)\b)/gi)].map((x) => num(x[1])))
  return clean({
    vendor, vendor_gstin: all.find((g) => !own.includes(g)), bill_no: tally?.[1] ?? findBillNo(text), bill_date: tally ? readDate(tally[2]) : dateLine,
    due_date: due ? readDate(due) : undefined,
    amount: rupeeLines.length || totals.length ? Math.max(...rupeeLines, ...totals) : undefined,
    business: findBusiness('', text, gstins) ?? undefined,
  })
}

function clean<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== '')) as T
}
