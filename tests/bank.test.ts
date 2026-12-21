import { describe, expect, it } from 'vitest'
import { bankParty } from '../src/lib/bank'

// Made-up narrations in the shapes HDFC prints.
describe('names from bank narrations', () => {
  const cases: [string, string, string][] = [
    ['11112222333344:FT - CR - 11112222333344 - SAMPLE RETAIL PRIVATE LIMITED', 'SAMPLE RETAIL PRIVATE LIMITED', 'sample retail private limited'],
    ['FT- VENDOR PAYMENT-99990000111122 - SAMPLE STORES PVT LTD-OPS A/C -', 'SAMPLE STORES PVT LTD', 'sample stores pvt ltd'],
    ['CHQ DEP - CTS CLG2 - MUMBAI CLEARING: SAMPLE CHEMIST :SAMPLE BANK', 'SAMPLE CHEMIST', 'sample chemist'],
    ['UPI-AUTOPAY-SAMPLESOFT-************ABCD@ICICI-ICIC0DC0099-111122223333-M', 'SAMPLESOFT', 'samplesoft'],
    ['UPI-XXXXXXXXXXX1234-UBIN0531839-111122223333-UPI', 'UPI with no name', ''],
    ['UPI-11112222333344-*****ABCD@OKHDFCBANK-111122223333-UPI', 'UPI with no name', ''],
    ['UPI-SAMPLE TRADERS-******1234@YBL-YESB0YBLUPI-111122223333-UPI', 'SAMPLE TRADERS', 'sample traders'],
    ['POS 123456XXXXXX1234 111122223333 27NOV26 18:49:41 2233554466 SAMPLESHOP', 'SAMPLESHOP', 'sampleshop'],
    ['A1B2C3D4E5/RAZPSAMPLE', 'RAZPSAMPLE', 'razpsample'],
    ['RVSL EDC RENTAL OCT26-ABC123', 'RVSL EDC RENTAL ABC123', 'rvsl edc rental'],
    ['NEFT CR-ICIC0SF0002-SAMPLE FOODS PVT LTD-ATOM FOODS LLP-IN1111', 'SAMPLE FOODS PVT LTD', 'sample foods pvt ltd'],
  ]
  it.each(cases)('%s', (narration, name, match) => {
    expect(bankParty(narration)).toEqual({ name, match })
  })
})
