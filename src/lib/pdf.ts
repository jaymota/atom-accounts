// Reads the text of a PDF in the browser (free, nothing leaves the computer).
import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

GlobalWorkerOptions.workerSrc = workerUrl

interface Piece { str: string; transform: number[]; hasEOL?: boolean }

/** The text, one printed line per line (pieces on the same height are joined left to right). */
export async function pdfText(data: ArrayBuffer, maxPages = 5): Promise<string> {
  const task = getDocument({ data })
  const doc = await task.promise
  const out: string[] = []
  for (let p = 1; p <= Math.min(doc.numPages, maxPages); p++) {
    const page = await doc.getPage(p)
    const items = (await page.getTextContent()).items as Piece[]
    const rows = new Map<number, Piece[]>()
    for (const it of items) {
      if (!it.str?.trim()) continue
      const y = Math.round(it.transform[5] / 3)
      rows.set(y, [...(rows.get(y) ?? []), it])
    }
    for (const y of [...rows.keys()].sort((a, b) => b - a)) {
      out.push(rows.get(y)!.sort((a, b) => a.transform[4] - b.transform[4]).map((i) => i.str.trim()).join(' '))
    }
  }
  await task.destroy()
  return out.join('\n')
}
