// The Friday upload: drop the week's files in one go. The system works out what each one is,
// checks it adds up, and saves it. Uploading the same days again never doubles anything.
import { useEffect, useState } from 'react'
import { Card, ErrorBox } from '../components/ui'
import { inboxChanged } from '../lib/counts'
import { BUSINESS_NAMES, istDate, istDateTime, type Business } from '../lib/format'
import { readHdfc } from '../lib/bank'
import { supabase } from '../lib/supabase'

interface Result { file: string; ok: boolean; text: string[] }
interface Info { business: Business; account_last4: string | null }
interface LastUpload { business: Business; to_date: string; created_at: string }

async function rowsOf(file: File): Promise<unknown[][]> {
  const XLSX = await import('xlsx') // the Excel reader is big: load it only when needed
  const wb = XLSX.read(await file.arrayBuffer(), { cellDates: false })
  return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' }) as unknown[][]
}

export default function Upload() {
  const [info, setInfo] = useState<Info[]>([])
  const [last, setLast] = useState<LastUpload[]>([])
  const [results, setResults] = useState<Result[]>([])
  const [busy, setBusy] = useState(false)
  const [drag, setDrag] = useState(false)

  const loadLast = () => supabase.from('bank_uploads').select('business, to_date, created_at').order('to_date', { ascending: false }).limit(50)
    .then(({ data }) => setLast((data ?? []) as LastUpload[]))
  useEffect(() => {
    supabase.from('business_info').select('business, account_last4').then(({ data }) => setInfo((data ?? []) as Info[]))
    loadLast()
  }, [])

  async function one(file: File): Promise<Result> {
    if (!/\.(xls|xlsx)$/i.test(file.name)) return { file: file.name, ok: false, text: ['Not handled yet. Tally, Razorpay, Amazon and COD files come in the next phases.'] }
    let s
    try { s = readHdfc(await rowsOf(file)) } catch { return { file: file.name, ok: false, text: ['Couldn’t open this file. Is it the .xls downloaded from HDFC NetBanking?'] } }
    if (!s.lines.length && s.problems.length) return { file: file.name, ok: false, text: s.problems }
    const biz = info.find((i) => i.account_last4 && i.account_last4 === s.last4)?.business
    if (!biz) return { file: file.name, ok: false, text: [`This statement is for an account ending ${s.last4 ?? '?'}, which isn’t one of ours here. Nothing saved.`] }
    if (s.problems.length) return { file: file.name, ok: false, text: [...s.problems, 'Nothing saved. Download the statement again from NetBanking.'] }
    const { data, error } = await supabase.rpc('add_bank_statement', {
      p_business: biz, p_last4: s.last4, p_file: file.name, p_from: s.from, p_to: s.to, p_opening: s.opening, p_closing: s.closing, p_lines: s.lines,
    })
    if (error) return { file: file.name, ok: false, text: [error.message] }
    const r = data as { added: number; skipped: number; sorted: number; gap: boolean; gap_after: string | null }
    return {
      file: file.name, ok: !r.gap,
      text: [
        `${BUSINESS_NAMES[biz]} bank, ${istDate(s.from)} – ${istDate(s.to)}. Adds up line by line ✓`,
        `${r.added} new line${r.added === 1 ? '' : 's'}${r.skipped ? `, ${r.skipped} already in (skipped)` : ''}. ${r.sorted} sorted by themselves.`,
        ...(r.gap ? [`Days may be missing: the statement before this ended on ${istDate(r.gap_after)} with a different balance. Upload the days in between.`] : []),
      ],
    }
  }

  async function take(files: FileList | File[]) {
    setBusy(true)
    const out: Result[] = []
    for (const f of [...files]) out.push(await one(f))
    setResults(out)
    setBusy(false)
    loadLast(); inboxChanged()
  }

  const lastFor = (b: Business) => last.find((l) => l.business === b)
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-bold text-brand">Friday upload</h2>
        <p className="text-sm text-stone-600">Drop all of this week’s files at once. Overlapping days are fine: nothing is ever counted twice.</p>
      </div>

      <label
        onDragOver={(e) => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); if (e.dataTransfer.files.length) take(e.dataTransfer.files) }}
        className={`flex min-h-40 cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-6 text-center ${drag ? 'border-brand bg-white' : 'border-stone-300 bg-white/60'}`}>
        <span className="text-lg font-semibold text-brand">{busy ? 'Reading…' : 'Drop files here, or tap to choose'}</span>
        <span className="mt-1 text-sm text-stone-500">HDFC statements (.xls) for now</span>
        <input type="file" multiple className="hidden" disabled={busy} accept=".xls,.xlsx,.csv"
          onChange={(e) => { if (e.target.files?.length) take(e.target.files); e.target.value = '' }} />
      </label>

      {results.map((r) => (
        <Card key={r.file} className={r.ok ? 'border-green-300' : 'border-red-300'}>
          <div className="font-semibold">{r.file}</div>
          {r.ok ? r.text.map((t) => <p key={t} className="text-sm text-stone-700">{t}</p>) : <ErrorBox>{r.text.join(' ')}</ErrorBox>}
        </Card>
      ))}

      <Card>
        <h3 className="mb-2 font-bold text-stone-800">Checklist</h3>
        <table className="w-full text-sm">
          <thead><tr className="text-left text-stone-500"><th className="pb-1">File</th><th className="pb-1">Correct up to</th></tr></thead>
          <tbody className="divide-y divide-stone-100">
            {(['eats', 'consultancy'] as Business[]).map((b) => {
              const l = lastFor(b)
              return (
                <tr key={b}>
                  <td className="py-2">HDFC bank statement · {BUSINESS_NAMES[b]}</td>
                  <td className="py-2">{l ? <>{istDate(l.to_date)} <span className="text-xs text-stone-400">(uploaded {istDateTime(l.created_at)})</span></> : <span className="text-red-700">not yet</span>}</td>
                </tr>
              )
            })}
            <tr className="text-stone-400"><td className="py-2">Tally sales register, credit notes, receivables</td><td>next phase</td></tr>
            <tr className="text-stone-400"><td className="py-2">Razorpay, Amazon, Elite COD</td><td>phase 3</td></tr>
          </tbody>
        </table>
      </Card>
    </div>
  )
}
