// All names, numbers and amounts here are made up.
import { describe, expect, it } from 'vitest'
import { subjectVendor, bankChanged, findAmount, findBusiness, findKind, guessEmail, hideAccounts, newPart, readBill, readDate } from '../supabase/functions/_shared/classify'

const REQUEST = `Dear all,
Requesting the payment for Mango Flavour
Project Name: Test Bar
Company Name: Sample Flavours Pvt Ltd
Company's Bank Details:
Bank Name: Example Bank
A/c No. : 123456789012
IFS Code: EXAM0001234
Total Amount: Rs: 12345.6
Attaching the invoice.
Best Regards
Some One
Atom Foods LLP | Atom Consultancy`

describe('emails', () => {
  it('hides account numbers but keeps phone, UTR and amounts', () => {
    expect(hideAccounts('A/c No. : 123456789012')).toBe('A/c No. : ••••9012')
    expect(hideAccounts('Account Number: 1234 5678 9012 34')).toBe('Account Number: ••••1234')
    expect(hideAccounts('A/c No: 111122223647.')).toBe('A/c No: ••••3647.')
    expect(hideAccounts('UTR 123456789012, call +91 98765 43210, Rs 1,23,450.00')).toContain('123456789012')
  })
  it('tells requests, payments, bills and the rest apart', () => {
    expect(findKind('Requesting the payment for Mango Flavour', REQUEST)).toBe('request')
    expect(findKind('Re: Requesting the payment', 'Hello,\n50% payment has been made.\n\nOn Mon, 7 Sep 2026 at 3:17 PM A <a@b.c> wrote:\n> Requesting payment')).toBe('paid')
    expect(findKind('Re: Payment request', 'Hello,\nPFA payment advice.')).toBe('paid')
    expect(findKind('Payment request for seeds', 'The invoice is attached.\nOnce the payment is processed, please share the transaction ID or payment confirmation.')).toBe('request')
    expect(findKind('Re: Payment request', 'Please share the tax invoice.')).toBe('request')
    expect(findKind("Payout Details - Aug'26", 'Below are the payout details for the sales.')).toBe('money_in')
    expect(findKind('Documents', 'PFA', ['Tax_Invoice_12.pdf'])).toBe('bill')
    expect(findKind('Team lunch on Friday', 'See you there')).toBe('other')
    expect(findKind('Sample Foods Payments | 123 - Shop | 1st to 7th', 'We have made a payment of Rs 500 to your account.')).toBe('money_in')
    expect(findKind('Credit Intimation to your account - SAMPLE LLP', 'Your account has been credited')).toBe('money_in')
    expect(findKind('Transaction Receipt for transaction carried out through Bank Plugin', 'Payment request processed')).toBe('paid')
    expect(findKind('Software without licence fees? Meet us', 'Ask for a quote today. Unsubscribe here')).toBe('other')
    expect(findKind('Seeds for the trial', 'We want to buy seeds. Bank details:\nIFSC: EXAM0000001\nOnce the payment is processed, please share the screenshot.')).toBe('request')
    expect(findKind('Re: Seeds for the trial', 'IFSC is EXAM0000001, thanks')).toBe('other')
  })
  it('cuts off the quoted reply, even when the "On … wrote:" line wraps', () => {
    expect(newPart('Done\n\nOn Mon, Sep 7, 2026 at 3:17 PM Some Person\n<a@b.c> wrote:\n> old')).toBe('Done')
  })
  it('finds the business without being fooled by the signature', () => {
    expect(findBusiness('Payment', REQUEST)).toBeNull()
    expect(findBusiness('Payment', REQUEST.replace('Sample Flavours Pvt Ltd', 'Atom Eats'))).toBe('eats')
    expect(findBusiness('Payment for Atom Consultancy', 'PFA')).toBe('consultancy')
    expect(findBusiness('', 'www.atomconsulting.in')).toBeNull()
    expect(findBusiness('', 'GSTIN 27AAAAA0000A1Z5', { eats: '27AAAAA0000A1Z5', consultancy: '27BBBBB0000B1Z5' })).toBe('eats')
  })
  it('reads amounts and names', () => {
    expect(guessEmail('x', REQUEST)).toMatchObject({ vendor: 'Sample Flavours Pvt Ltd', amount: 12345.6, project: 'Test Bar' })
    expect(findAmount('shared the invoice of Rs. 790. The details')).toBe(790)
    expect(findAmount('Total Amount: 1,23,450.00/-')).toBe(123450)
    expect(findAmount('one for Rs 100 and one for Rs 200')).toBeUndefined()
  })
  it('warns when bank details change, not on ordinary bank details', () => {
    expect(bankChanged('Update', 'Please note our bank account details have changed.')).toBe(true)
    expect(bankChanged('Invoice', 'Kindly pay to our new bank account')).toBe(true)
    expect(bankChanged('Requesting', REQUEST)).toBe(false)
  })
})

describe('bills', () => {
  it('reads dates day first', () => {
    expect(readDate('Date: 05-10-2026')).toBe('2026-10-05')
    expect(readDate('1-Oct-26')).toBe('2026-10-01')
    expect(readDate('31-02-2026')).toBeUndefined()
  })
  it('reads a simple bill', () => {
    const t = `Tax Invoice\nSample Traders Pvt Ltd\nGSTIN 29CCCCC0000C1Z5\nBuyer\nAtom Consultancy\nGSTIN 27BBBBB0000B1Z5\nInvoice No.: ST/26-27/118\nInvoice Date: 12-Nov-26\nTaxable 1,000.00\nTotal ₹ 1,180.00`
    expect(readBill(t, { eats: '27AAAAA0000A1Z5', consultancy: '27BBBBB0000B1Z5' })).toEqual({
      vendor: 'Sample Traders Pvt Ltd', vendor_gstin: '29CCCCC0000C1Z5', bill_no: 'ST/26-27/118', bill_date: '2026-11-12', amount: 1180, business: 'consultancy' })
  })
  it('reads a Tally bill: number under the heading, total on its own ₹ line', () => {
    const t = `Tax Invoice\nInvoice No. Dated\nSample Foods Pvt Ltd Invoice No. Dated\n12, Some Road, SF/26-27/45 3-Oct-26\nGSTIN/UIN: 27DDDDD0000D1Z5\nTotal 0.800 kg.\nTotal 5.500 kg.\n₹ 4,321.00\nTaxable Total 4,115.00 205.75`
    expect(readBill('Sample Co LLP\nGrand Total 12345.6').amount).toBe(12345.6)
    expect(readBill(t)).toMatchObject({ vendor: 'Sample Foods Pvt Ltd', bill_no: 'SF/26-27/45', bill_date: '2026-10-03', amount: 4321 })
  })
})

describe('vendor from the subject', () => {
  it('reads company names and skips goods', () => {
    expect(subjectVendor('Urgent: Payment Request for Sample Courier Pvt. Ltd')).toBe('Sample Courier Pvt. Ltd')
    expect(subjectVendor('Advance Payment Request - Sample Plast Industries')).toBe('Sample Plast Industries')
    expect(subjectVendor('Tax Invoice - Sample Chips')).toBe('Sample Chips')
    expect(subjectVendor('Requesting the payment for Butter Flavour')).toBeUndefined()
    expect(subjectVendor('Invoice Soft Copy :- 2611.')).toBeUndefined()
    expect(subjectVendor("Fwd: Tax Invoice - Sample Flea Market December'26 (Attn: Atom Eats )")).toBe('Sample Flea Market')
  })
})

describe('the team’s fixed email format', () => {
  const FORMAT = `Business: Atom Eats
Vendor: Sample Packaging Pvt Ltd
Amount: ₹12,345.50
Invoice no: SP/1234
Due date: 28 Dec 2026

Thanks,
Someone
Atom Eats | Atom Consultancy

---------- Forwarded message ---------
From: Sample Packaging <bills@example.com>
Subject: Invoice
Please find the invoice. Total: 99,999. Kindly pay to our new bank account.`
  const SUBJECT = 'Payment request - Sample Packaging Pvt Ltd - Atom Eats'

  it('reads every field from the top block', () => {
    expect(findKind(SUBJECT, FORMAT, ['invoice.pdf'])).toBe('request')
    expect(findBusiness(SUBJECT, newPart(FORMAT))).toBe('eats')
    expect(guessEmail(SUBJECT, FORMAT)).toMatchObject({ vendor: 'Sample Packaging Pvt Ltd', amount: 12345.5, bill_no: 'SP/1234', due_date: '2026-12-28' })
  })

  it('takes the business line over anything else', () => {
    expect(findBusiness('Payment request - X - Atom Eats', 'Business: Consultancy\nProject: Test Bar')).toBe('consultancy')
    expect(findBusiness('Payment request', 'Business: Atom Consultancy\nVendor: X')).toBe('consultancy')
    expect(guessEmail('Payment request', 'Business: Consultancy\nVendor: Sample Foods\nAmount: 5000\nProject: Test Bar')).toMatchObject({ vendor: 'Sample Foods', amount: 5000, project: 'Test Bar' })
  })
})
