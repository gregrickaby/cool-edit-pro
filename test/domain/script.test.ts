import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  SCRIPT_MAX_BYTES,
  SCRIPT_MAX_SCRIPTS,
  SCRIPT_MAX_STEPS,
  parseCollection,
  scaleSelection,
  scriptModeFor,
  writeCollection,
} from '../../src/domain/script.ts'
import type { ScaleTarget, ScriptCollection } from '../../src/domain/script.ts'

const crlf = (s: string) => s.replace(/\n/g, '\r\n')

test('every Selected form parses', () => {
  const c = parseCollection(
    [
      'Title: T',
      'Mode: 4',
      'Selected: none at 10',
      'cmd: A',
      'Selected: none at 11 scaled 100',
      'cmd: B',
      'Selected: none at 12 SR 22050',
      'cmd: C',
      'Selected: 5 to 9',
      'cmd: D',
      'Selected: 5 to 9 scaled 100 SR 44100',
      'cmd: E',
      'Selected: none at 0 scaled 0 SR 44100',
      'End:',
    ].join('\n'),
  )
  assert.deepEqual(
    c.scripts[0].steps.map((s) => [s.command, s.selection]),
    [
      ['A', { from: 10 }],
      ['B', { from: 11, scaled: 100 }],
      ['C', { from: 12, rate: 22050 }],
      ['D', { from: 5, to: 9 }],
      ['E', { from: 5, to: 9, scaled: 100, rate: 44100 }],
      ['', { from: 0, scaled: 0, rate: 44100 }],
    ],
  )
})

test('LF and CRLF read the same, and the collection title is optional', () => {
  const text = 'Collection: Mine\n\nTitle: One\nDescription: a\nDescription: b\nMode: 2\n\ncmd: Reverse\n\nEnd:\n'
  const a = parseCollection(text)
  assert.deepEqual(a, parseCollection(crlf(text)))
  assert.equal(a.title, 'Mine')
  assert.deepEqual(a.scripts[0].description, ['a', 'b'])
  assert.equal(parseCollection('Title: X\nEnd:\n').title, undefined)
})

test('params keep empty values and a missing mode means 1', () => {
  const c = parseCollection('Title: P\ncmd: Echo\n1: 64\n2: \n3:\n4: a: b\nEnd:\n')
  assert.deepEqual(c.scripts[0].steps[0].params, ['64', '', '', 'a: b'])
  assert.equal(c.scripts[0].mode, 1)
})

test('Data and unknown lines stay on the step, and numbered lines after Data stay with them', () => {
  const c = parseCollection(
    [
      'Title: D',
      'Mode: 1',
      'cmd: Wave',
      '1: x',
      'Selected: none at 3',
      'Data Scaling: size 99',
      'Data: Cue List',
      '1: 7',
      'Whatever this is',
      'End:',
    ].join('\n'),
  )
  const [wave, last] = c.scripts[0].steps
  assert.deepEqual(wave.params, ['x'])
  assert.deepEqual(last.extra, ['Data Scaling: size 99', 'Data: Cue List', '1: 7', 'Whatever this is'])
  assert.equal(last.command, '')
})

test('a script without End: is closed at the end of the text, and Title: closes the one before', () => {
  const c = parseCollection('Title: A\nMode: 1\ncmd: Cut\nTitle: B\nMode: 2\ncmd: Paste')
  assert.deepEqual(
    c.scripts.map((s) => [s.title, s.mode, s.steps.map((x) => x.command)]),
    [
      ['A', 1, ['Cut']],
      ['B', 2, ['Paste']],
    ],
  )
})

test('bad input throws', () => {
  assert.throws(() => parseCollection('Title: A\nMode: 3\n'), /mode/)
  assert.throws(() => parseCollection('Title: A\nMode: x\n'), /mode/)
  assert.throws(() => parseCollection('Title: A\nSelected: nowhere\n'), /selection/)
  assert.throws(() => parseCollection('Title: A\nSelected: 1 to\n'), /selection/)
  assert.throws(() => parseCollection('Title: A\nSelected: none at 1e3\n'), /selection/)
  assert.throws(() => parseCollection('Title: A\nSelected: none at 99999999999999999999\n'), /selection position/)
})

test('size, script and step limits throw', () => {
  assert.throws(() => parseCollection('x'.repeat(SCRIPT_MAX_BYTES + 1)), /larger/)
  assert.doesNotThrow(() => parseCollection('Title: A\n'.repeat(SCRIPT_MAX_SCRIPTS)))
  assert.throws(() => parseCollection('Title: A\n'.repeat(SCRIPT_MAX_SCRIPTS + 1)), /scripts/)
  assert.doesNotThrow(() => parseCollection('Title: A\n' + 'cmd: X\n'.repeat(SCRIPT_MAX_STEPS)))
  assert.throws(() => parseCollection('Title: A\n' + 'cmd: X\n'.repeat(SCRIPT_MAX_STEPS + 1)), /steps/)
})

test('writeCollection gives the exact CRLF text for a minimal collection', () => {
  const c: ScriptCollection = {
    title: 'Mine',
    scripts: [
      {
        title: 'One',
        description: ['Does a thing.'],
        mode: 4,
        steps: [
          { selection: { from: 0, to: 99, scaled: 100, rate: 44100 }, command: 'Reverse', params: [], extra: [] },
          { command: 'Delay Effects\\Echo', params: ['64', ''], extra: [] },
          { selection: { from: 7 }, command: '', params: [], extra: [] },
        ],
      },
    ],
  }
  assert.equal(
    writeCollection(c),
    crlf(
      [
        'Collection: Mine',
        '',
        'Title: One',
        'Description: Does a thing.',
        'Mode: 4',
        '',
        'Selected: 0 to 99 scaled 100 SR 44100',
        'cmd: Reverse',
        '',
        'cmd: Delay Effects\\Echo',
        '1: 64',
        '2: ',
        '',
        'Selected: none at 7',
        'End:',
        '',
      ].join('\n'),
    ),
  )
})

test('a script with no closing selection gets a blank line before End:', () => {
  const text = writeCollection({
    scripts: [{ title: 'S', description: [], mode: 1, steps: [{ command: 'Cut', params: [], extra: [] }] }],
  })
  assert.equal(text, crlf('\nTitle: S\nMode: 1\n\ncmd: Cut\n\nEnd:\n'))
})

test('parse(write(x)) equals x', () => {
  const c: ScriptCollection = {
    title: 'Round',
    scripts: [
      {
        title: 'A',
        description: ['d1', 'd2'],
        mode: 2,
        steps: [
          { selection: { from: 1, to: 2, scaled: 0, rate: 8000 }, command: 'Cut', params: ['', 'x: y'], extra: [] },
          {
            selection: { from: 5 },
            command: '',
            params: [],
            extra: ['Data Scaling: size 4', 'Data: Cue List', '1: 3'],
          },
          { command: 'Paste', params: [], extra: ['stray'] },
          { selection: { from: 0, scaled: 10 }, command: '', params: [], extra: [] },
        ],
      },
      { title: 'B', description: [], mode: 1, steps: [] },
    ],
  }
  assert.deepEqual(parseCollection(writeCollection(c)), c)
  assert.throws(() =>
    writeCollection({ scripts: [{ ...c.scripts[1], steps: [{ command: '', params: ['1'], extra: [] }] }] }),
  )
})

const target = (over: Partial<ScaleTarget>): ScaleTarget => ({
  mode: 1,
  rate: 44100,
  length: 1000,
  selStart: 0,
  cursor: 0,
  relative: false,
  ...over,
})

test('mode 1 scales by rate only and does not clamp', () => {
  assert.deepEqual(scaleSelection({ from: 100, to: 199, rate: 22050 }, target({})), { start: 200, end: 399 })
  assert.deepEqual(scaleSelection({ from: 100, to: 199, scaled: 50 }, target({})), { start: 100, end: 199 })
  assert.deepEqual(scaleSelection({ from: 5000 }, target({ length: 10 })), { start: 5000, end: 4999 })
  assert.deepEqual(scaleSelection({ from: 3, to: 4 }, target({})), { start: 3, end: 4 })
})

test('mode 2 scales by length over scaled, falls back to rate, and adds the cursor only when relative', () => {
  const sel = { from: 0, to: 49, scaled: 100, rate: 44100 }
  assert.deepEqual(scaleSelection(sel, target({ mode: 2, length: 1000 })), { start: 0, end: 499 })
  assert.deepEqual(scaleSelection(sel, target({ mode: 2, length: 1000, cursor: 200 })), { start: 0, end: 499 })
  assert.deepEqual(scaleSelection(sel, target({ mode: 2, length: 1000, cursor: 200, relative: true })), {
    start: 200,
    end: 699,
  })
  assert.deepEqual(scaleSelection({ from: 0, to: 99, scaled: 0, rate: 22050 }, target({ mode: 2, length: 1000 })), {
    start: 0,
    end: 199,
  })
})

test('mode 4 adds the selection start and clamps to the wave', () => {
  const t = target({ mode: 4, length: 100, selStart: 50 })
  assert.deepEqual(scaleSelection({ from: 0, to: 9, scaled: 100 }, t), { start: 50, end: 59 })
  assert.deepEqual(scaleSelection({ from: 0, to: 99, scaled: 100 }, t), { start: 50, end: 99 })
  assert.deepEqual(scaleSelection({ from: 90, to: 99, scaled: 100 }, t), { start: 99, end: 99 })
  assert.deepEqual(scaleSelection({ from: 10, scaled: 100 }, t), { start: 60, end: 59 })
  assert.deepEqual(scaleSelection({ from: 100, scaled: 100 }, t), { start: 99, end: 98 })
  assert.deepEqual(scaleSelection({ from: 0 }, target({ mode: 2, length: 0 })), { start: 0, end: -1 })
})

test('scaled positions truncate and the end scales one past the last frame', () => {
  const t = target({ mode: 2, length: 10 })
  assert.deepEqual(scaleSelection({ from: 1, to: 1, scaled: 3 }, t), { start: 3, end: 5 })
  assert.deepEqual(scaleSelection({ from: 2, scaled: 3 }, t), { start: 6, end: 5 })
  assert.deepEqual(scaleSelection({ from: 1, to: 1, rate: 3 }, target({ rate: 10 })), { start: 3, end: 5 })
})

test('scriptModeFor picks 1, 2 or 4', () => {
  assert.equal(scriptModeFor({ hasWave: false, hasSelection: false }), 1)
  assert.equal(scriptModeFor({ hasWave: false, hasSelection: true }), 1)
  assert.equal(scriptModeFor({ hasWave: true, hasSelection: false }), 2)
  assert.equal(scriptModeFor({ hasWave: true, hasSelection: true }), 4)
})

// Optional local sample files in the gitignored reference/ folder. Tests skip without it.
const raw = join(import.meta.dirname, '..', '..', 'reference', 'cep', 'raw')
const realFiles = ['0376_0096a508.bin', '0377_0096b236.bin', '0378_0096b4a6.bin', '0379_0096bf7f.bin']

for (const name of realFiles) {
  test(`Cool Edit's script file ${name} parses and round trips`, { skip: !existsSync(join(raw, name)) }, () => {
    const text = readFileSync(join(raw, name), 'latin1')
    const c = parseCollection(text)
    assert.ok(c.title && c.title.length > 0)
    assert.ok(c.scripts.length > 0)
    for (const s of c.scripts) {
      assert.ok(s.title.length > 0)
      assert.ok([1, 2, 4].includes(s.mode))
      assert.ok(s.steps.length > 0)
    }
    assert.deepEqual(parseCollection(writeCollection(c)), c)
  })
}
