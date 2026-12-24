import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { handleLine } from '../../mcp/protocol.ts'

const call = async (msg: unknown) => {
  const out = await handleLine(JSON.stringify(msg))
  return out === null ? null : JSON.parse(out)
}

test('initialize answers with the protocol version and tools capability', async () => {
  const r = await call({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } })
  assert.equal(r.id, 1)
  assert.equal(r.result.protocolVersion, '2025-06-18')
  assert.deepEqual(r.result.capabilities, { tools: {} })
  assert.equal(r.result.serverInfo.name, 'cool-edit-pro')
  assert.equal(r.result.serverInfo.version, JSON.parse(readFileSync('package.json', 'utf8')).version)
})

test('notifications get no reply', async () => {
  assert.equal(await call({ jsonrpc: '2.0', method: 'notifications/initialized' }), null)
})

test('tools/list lists the tools', async () => {
  const r = await call({ jsonrpc: '2.0', id: 'a', method: 'tools/list' })
  assert.equal(r.result.tools.length, 4)
})

test('tools/call returns the tool result', async () => {
  const r = await call({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_presets', arguments: {} } })
  assert.equal(r.result.content[0].type, 'text')
})

test('ping, unknown methods and bad JSON', async () => {
  assert.deepEqual((await call({ jsonrpc: '2.0', id: 3, method: 'ping' })).result, {})
  assert.equal((await call({ jsonrpc: '2.0', id: 4, method: 'nope' })).error.code, -32601)
  assert.equal(JSON.parse((await handleLine('{')) ?? '').error.code, -32700)
  assert.equal((await call({ id: 5 })).error.code, -32600)
})
