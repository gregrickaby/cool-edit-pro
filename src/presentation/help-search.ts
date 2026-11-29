// The script of help/search.html: loads search-index.json and lists matching pages as you type.

import { readSearchIndex, searchHelp, type HelpSearchEntry } from './help-search-model.ts'

const input = document.getElementById('search-input') as HTMLInputElement | null
const results = document.getElementById('search-results')
const status = document.getElementById('search-status')

const render = (entries: readonly HelpSearchEntry[], query: string): void => {
  if (!results || !status) return
  const hits = searchHelp(entries, query)
  results.replaceChildren(
    ...hits.map((hit) => {
      const item = document.createElement('li')
      const link = document.createElement('a')
      link.href = `${hit.page}.html`
      link.textContent = hit.title
      const snippet = document.createElement('p')
      snippet.textContent = hit.snippet
      item.append(link, snippet)
      return item
    }),
  )
  status.textContent =
    query.trim() === '' ? 'Type a word to search.' : hits.length === 1 ? '1 page found.' : `${hits.length} pages found.`
}

const start = async (): Promise<void> => {
  if (!input) return
  let entries: HelpSearchEntry[] = []
  try {
    const response = await fetch('search-index.json')
    entries = readSearchIndex(await response.json())
  } catch {
    if (status) status.textContent = 'The search index could not be loaded.'
    return
  }
  const update = (): void => render(entries, input.value)
  input.addEventListener('input', update)
  update()
}

void start()
