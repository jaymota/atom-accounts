import type { Business } from './format'

export type Kind = 'request' | 'bill' | 'paid' | 'expense' | 'money_in' | 'other'
export type EntryKind = 'bill' | 'paid' | 'expense' | 'money_in'

export interface FileRef { path?: string; name: string; mime?: string; size?: number; problem?: string }
export interface Email {
  id: string; gmail_id: string; thread_id: string | null; from_addr: string; from_name: string | null; subject: string
  received_at: string; body_text: string | null; files: FileRef[]; kind: Kind; business: Business | null
  guess: { vendor?: string; amount?: number; bill_no?: string; project?: string; bill_date?: string; due_date?: string }; bank_change: boolean; problem: string | null
  status: 'new' | 'done' | 'ignored'; handled_at: string | null; handler: { name: string } | null
}
export interface Entry {
  paid_said_at?: string | null; paid_note?: string | null
  id: string; email_id: string | null; business: Business; kind: EntryKind; party: string; bill_no: string | null
  bill_date: string | null; due_date: string | null; amount: number; note: string | null; pays: string | null
  cancelled_at: string | null; cancel_reason: string | null; created_at: string
}

export const KIND_NAMES: Record<Kind, string> = {
  request: 'Payment request', bill: 'Bill', paid: 'Payment made', expense: 'Expense', money_in: 'Money coming in', other: 'Other',
}
export const ENTRY_NAMES: Record<EntryKind, string> = { bill: 'Bill to pay', paid: 'Payment made', expense: 'Expense', money_in: 'Money coming in' }

/** Opens the email in Gmail (only works when logged in to the accounts mailbox). */
export const gmailLink = (gmailId: string) => `https://mail.google.com/mail/u/?authuser=accounts@atomconsulting.in#all/${gmailId}`

export const EMAIL_COLUMNS = 'id, gmail_id, thread_id, from_addr, from_name, subject, received_at, body_text, files, kind, business, guess, bank_change, problem, status, handled_at, handler:people!inbox_emails_handled_by_fkey(name)'

export interface Bill extends Entry { state: 'open' | 'said' | 'bank' | 'cancelled'; paid_on: string | null }
export const STATE_NAMES: Record<Bill['state'], string> = { open: 'To pay', said: 'Paid (email says)', bank: 'Paid (seen in bank)', cancelled: 'Cancelled' }
