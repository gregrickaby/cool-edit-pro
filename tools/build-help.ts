// Turns docs/help/*.md into public/help/*.html. Supports a small Markdown subset: headings, paragraphs, lists, bold,
// inline code, links and tables. All text is escaped, and pages carry no inline script or style, for the CSP.

import { copyFileSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { HelpSearchEntry } from '../src/presentation/help-search-model.ts'

const escapeHtml = (text: string): string =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

const safeHref = (href: string): string | null => {
  if (/^https?:\/\//i.test(href) || /^mailto:/i.test(href)) return href
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//')) return null
  return href.replace(/\.md(?=$|#)/, '.html')
}

const inlineText = (text: string): string => escapeHtml(text).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')

const inlineLinks = (text: string): string => {
  let out = ''
  let rest = text
  const link = /\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))*)\)/
  for (let m = link.exec(rest); m; m = link.exec(rest)) {
    out += inlineText(rest.slice(0, m.index))
    const href = safeHref(m[2])
    out += href === null ? inlineText(m[1]) : `<a href="${escapeHtml(href)}">${inlineText(m[1])}</a>`
    rest = rest.slice(m.index + m[0].length)
  }
  return out + inlineText(rest)
}

/** Renders one line of inline Markdown: code spans first, so their text stays literal. */
const inline = (text: string): string =>
  text
    .split(/(`[^`]+`)/)
    .map((part) =>
      part.length > 1 && part.startsWith('`') && part.endsWith('`')
        ? `<code>${escapeHtml(part.slice(1, -1))}</code>`
        : inlineLinks(part),
    )
    .join('')

const cells = (row: string): string[] =>
  row
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim())

const listItem = /^(\s*)([-*]|\d+\.)\s+(.*)$/
const isTableRule = (line: string): boolean => /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line)

/** Whether a table starts at line `i`: a line starting with `|`, then a rule line. */
const tableStarts = (lines: readonly string[], i: number): boolean =>
  lines[i].trim().startsWith('|') && i + 1 < lines.length && isTableRule(lines[i + 1])

/** Converts the Markdown subset to an HTML fragment. */
export const markdownToHtml = (md: string): string => {
  const lines = md.replaceAll('\r\n', '\n').split('\n')
  const blocks: string[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (line.trim() === '') {
      i++
      continue
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) {
      const level = heading[1].length
      blocks.push(`<h${level}>${inline(heading[2].trim())}</h${level}>`)
      i++
      continue
    }
    if (tableStarts(lines, i)) {
      const head = cells(line)
        .map((c) => `<th>${inline(c)}</th>`)
        .join('')
      const rows: string[] = []
      i += 2
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(
          `<tr>${cells(lines[i])
            .map((c) => `<td>${inline(c)}</td>`)
            .join('')}</tr>`,
        )
        i++
      }
      blocks.push(`<table>\n<thead>\n<tr>${head}</tr>\n</thead>\n<tbody>\n${rows.join('\n')}\n</tbody>\n</table>`)
      continue
    }
    const first = listItem.exec(line)
    if (first) {
      const tag = /\d/.test(first[2]) ? 'ol' : 'ul'
      const items: string[] = []
      while (i < lines.length && lines[i].trim() !== '') {
        const item = listItem.exec(lines[i])
        if (item) items.push(item[3].trim())
        else if (/^\s+/.test(lines[i]) && items.length > 0) items[items.length - 1] += ` ${lines[i].trim()}`
        else break
        i++
      }
      blocks.push(`<${tag}>\n${items.map((t) => `<li>${inline(t)}</li>`).join('\n')}\n</${tag}>`)
      continue
    }
    const para: string[] = []
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^#{1,6}\s/.test(lines[i]) &&
      !listItem.test(lines[i]) &&
      !tableStarts(lines, i)
    ) {
      para.push(lines[i].trim())
      i++
    }
    blocks.push(`<p>${inline(para.join(' '))}</p>`)
  }
  return blocks.join('\n')
}

/** The text of the page's first heading, or "Help". */
export const pageTitle = (md: string): string => /^#{1,6}\s+(.*)$/m.exec(md)?.[1].trim() ?? 'Help'

/** A whole help page: the converted Markdown in a document that links help.css. */
export const helpPage = (md: string): string => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'">
<title>${escapeHtml(pageTitle(md))} - Cool Edit Pro Help</title>
<link rel="stylesheet" href="help.css">
</head>
<body>
<nav><a href="index.html">Contents</a> <a href="search.html">Search</a></nav>
<main>
${markdownToHtml(md)}
</main>
</body>
</html>
`

/** One line of inline Markdown as plain text: link text kept, markup dropped. */
const plainInline = (text: string): string =>
  text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')

/** The page's search index entry: its title, headings, and body text as plain text. */
export const searchEntry = (page: string, md: string): HelpSearchEntry => {
  const headings: string[] = []
  const text: string[] = []
  for (const line of md.replaceAll('\r\n', '\n').split('\n')) {
    const heading = /^#{1,6}\s+(.*)$/.exec(line)
    if (heading) headings.push(plainInline(heading[1].trim()))
    else if (isTableRule(line)) continue
    else {
      const plain = plainInline(line.replace(listItem, '$3').replaceAll('|', ' ')).replace(/\s+/g, ' ').trim()
      if (plain !== '') text.push(plain)
    }
  }
  return { page, title: pageTitle(md), headings, text: text.join(' ') }
}

/** The search page: a box and a result list, filled by the compiled help-search script. */
export const searchPage = (): string => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'">
<title>Search - Cool Edit Pro Help</title>
<link rel="stylesheet" href="help.css">
<script type="module" src="../dist/presentation/help-search.js"></script>
</head>
<body>
<nav><a href="index.html">Contents</a> <a href="search.html">Search</a></nav>
<main>
<h1>Search</h1>
<p><label for="search-input">Search the help for</label> <input type="search" id="search-input" autocomplete="off" autofocus></p>
<p id="search-status" aria-live="polite">Loading the search index.</p>
<ul id="search-results" class="search-results"></ul>
</main>
</body>
</html>
`

const build = (source: string, target: string): number => {
  mkdirSync(target, { recursive: true })
  const pages = readdirSync(source)
    .filter((f) => f.endsWith('.md'))
    .toSorted()
  const entries: HelpSearchEntry[] = []
  for (const page of pages) {
    const md = readFileSync(join(source, page), 'utf8')
    const name = page.replace(/\.md$/, '')
    writeFileSync(join(target, `${name}.html`), helpPage(md))
    entries.push(searchEntry(name, md))
  }
  writeFileSync(join(target, 'search.html'), searchPage())
  writeFileSync(join(target, 'search-index.json'), JSON.stringify(entries))
  copyFileSync(join(source, 'help.css'), join(target, 'help.css'))
  return pages.length
}

if (import.meta.main) {
  const root = join(import.meta.dirname, '..')
  const count = build(join(root, 'docs', 'help'), join(root, 'public', 'help'))
  console.log(`Built ${count} help pages.`)
}
