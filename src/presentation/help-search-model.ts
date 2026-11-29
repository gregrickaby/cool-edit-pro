// The help search: the index entry for each page, and the matcher that ranks pages for a query.

export interface HelpSearchEntry {
  readonly page: string
  readonly title: string
  readonly headings: readonly string[]
  readonly text: string
}

export interface HelpSearchHit {
  readonly page: string
  readonly title: string
  readonly snippet: string
}

/** The query's words, lowercased. */
export const queryWords = (query: string): string[] =>
  query
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 0)

const SNIPPET_BEFORE = 40
const SNIPPET_LENGTH = 160

/** A short piece of the text around the first word found, or its start. */
export const snippetFor = (text: string, words: readonly string[]): string => {
  const lower = text.toLowerCase()
  const at = words.map((w) => lower.indexOf(w)).filter((i) => i >= 0)
  const first = at.length > 0 ? Math.min(...at) : 0
  const start = Math.max(0, first - SNIPPET_BEFORE)
  const end = Math.min(text.length, start + SNIPPET_LENGTH)
  return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`
}

/** Pages holding every word of the query, best first: title words weigh 10, heading words 5, text words 1. */
export const searchHelp = (entries: readonly HelpSearchEntry[], query: string): HelpSearchHit[] => {
  const words = queryWords(query)
  if (words.length === 0) return []
  const scored: { hit: HelpSearchHit; score: number; order: number }[] = []
  entries.forEach((entry, order) => {
    const title = entry.title.toLowerCase()
    const headings = entry.headings.join('\n').toLowerCase()
    const text = entry.text.toLowerCase()
    let score = 0
    for (const word of words) {
      const s = (title.includes(word) ? 10 : 0) + (headings.includes(word) ? 5 : 0) + (text.includes(word) ? 1 : 0)
      if (s === 0) return
      score += s
    }
    scored.push({ hit: { page: entry.page, title: entry.title, snippet: snippetFor(entry.text, words) }, score, order })
  })
  return scored.toSorted((a, b) => b.score - a.score || a.order - b.order).map((s) => s.hit)
}

/** Keeps only well-formed entries from parsed JSON. */
export const readSearchIndex = (data: unknown): HelpSearchEntry[] => {
  if (!Array.isArray(data)) return []
  return data.filter(
    (e): e is HelpSearchEntry =>
      typeof e === 'object' &&
      e !== null &&
      typeof e.page === 'string' &&
      /^[a-z0-9-]+$/.test(e.page) &&
      typeof e.title === 'string' &&
      typeof e.text === 'string' &&
      Array.isArray(e.headings) &&
      e.headings.every((h: unknown) => typeof h === 'string'),
  )
}
