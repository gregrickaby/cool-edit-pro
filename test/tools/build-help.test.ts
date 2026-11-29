import { test } from 'node:test'
import assert from 'node:assert/strict'
import { helpPage, markdownToHtml, pageTitle, searchEntry, searchPage } from '../../tools/build-help.ts'

test('headings, paragraphs and soft line breaks', () => {
  assert.equal(markdownToHtml('# Title\n\nOne\nline.\n\n## Part'), '<h1>Title</h1>\n<p>One line.</p>\n<h2>Part</h2>')
})

test('unordered and ordered lists', () => {
  assert.equal(markdownToHtml('- a\n- b'), '<ul>\n<li>a</li>\n<li>b</li>\n</ul>')
  assert.equal(markdownToHtml('1. a\n2. b'), '<ol>\n<li>a</li>\n<li>b</li>\n</ol>')
})

test('a list item continues on an indented line', () => {
  assert.equal(markdownToHtml('- one\n  two'), '<ul>\n<li>one two</li>\n</ul>')
})

test('bold, inline code and links', () => {
  assert.equal(
    markdownToHtml('**OK** runs `x < y` see [Echo](echo.md#top).'),
    '<p><strong>OK</strong> runs <code>x &lt; y</code> see <a href="echo.html#top">Echo</a>.</p>',
  )
})

test('code spans keep their text literal', () => {
  assert.equal(markdownToHtml('`**a**`'), '<p><code>**a**</code></p>')
})

test('escapes all text and attributes', () => {
  assert.equal(
    markdownToHtml('<script>alert("x")</script> & [a"b](x.html?a=1&b=2)'),
    '<p>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; <a href="x.html?a=1&amp;b=2">a&quot;b</a></p>',
  )
})

test('drops links with unsafe schemes', () => {
  assert.equal(markdownToHtml('[x](javascript:alert(1))'), '<p>x</p>')
  assert.equal(markdownToHtml('[x](https://example.com)'), '<p><a href="https://example.com">x</a></p>')
})

test('tables with a header row', () => {
  assert.equal(
    markdownToHtml('| Control | Range |\n| --- | --- |\n| **Gain** | 0 to 10 |'),
    '<table>\n<thead>\n<tr><th>Control</th><th>Range</th></tr>\n</thead>\n<tbody>\n<tr><td><strong>Gain</strong></td><td>0 to 10</td></tr>\n</tbody>\n</table>',
  )
})

test('pageTitle reads the first heading', () => {
  assert.equal(pageTitle('Intro\n\n# Echo & More\n'), 'Echo & More')
  assert.equal(pageTitle('no heading'), 'Help')
})

test('helpPage links the stylesheet and emits no inline script or style', () => {
  const html = helpPage('# Echo\n\nText.')
  assert.match(html, /^<!doctype html>/)
  assert.match(html, /<title>Echo - Cool Edit Pro Help<\/title>/)
  assert.match(html, /<link rel="stylesheet" href="help\.css">/)
  assert.doesNotMatch(html, /<script|style=|<style/)
})

test('helpPage links Contents and Search', () => {
  const html = helpPage('# Echo')
  assert.match(html, /<a href="index\.html">Contents<\/a>/)
  assert.match(html, /<a href="search\.html">Search<\/a>/)
})

test('searchEntry holds the title, headings and plain text', () => {
  assert.deepEqual(
    searchEntry(
      'echo',
      '# Echo\n\nRuns **OK** with `x` see [Delay](delay.md).\n\n## Settings\n\n- one\n\n| A | B |\n| --- | --- |\n| c | d |',
    ),
    { page: 'echo', title: 'Echo', headings: ['Echo', 'Settings'], text: 'Runs OK with x see Delay. one A B c d' },
  )
})

test('searchPage loads its script from a file, with no inline script or style', () => {
  const html = searchPage()
  assert.match(html, /<script type="module" src="\.\.\/dist\/presentation\/help-search\.js"><\/script>/)
  assert.match(html, /script-src 'self'; connect-src 'self'/)
  assert.match(html, /id="search-input"/)
  assert.doesNotMatch(html, /<script>|<script type="module">|style=|<style/)
})

test('a line that starts with a pipe but opens no table is a paragraph', () => {
  assert.equal(markdownToHtml('| not a table'), '<p>| not a table</p>')
  assert.equal(markdownToHtml('Text\n| more'), '<p>Text | more</p>')
  assert.equal(
    markdownToHtml('Text\n| a |\n| --- |\n| b |'),
    '<p>Text</p>\n<table>\n<thead>\n<tr><th>a</th></tr>\n</thead>\n<tbody>\n<tr><td>b</td></tr>\n</tbody>\n</table>',
  )
})
