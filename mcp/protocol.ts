// The MCP stdio protocol: JSON-RPC 2.0, one message per line.
import { callTool, toolList } from './tools.ts'

const SERVER_INFO = { name: 'cool-edit-pro', version: '1.0.0' }
const DEFAULT_PROTOCOL = '2025-06-18'

type Id = string | number | null

const reply = (id: Id, result: unknown) => JSON.stringify({ jsonrpc: '2.0', id, result })
const fail = (id: Id, code: number, message: string) => JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } })

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Handles one line from the client. Returns the reply line, or null for a notification. */
export async function handleLine(line: string): Promise<string | null> {
  let msg: unknown
  try {
    msg = JSON.parse(line)
  } catch {
    return fail(null, -32700, 'Parse error')
  }
  if (!isRecord(msg) || typeof msg.method !== 'string') {
    const id = isRecord(msg) && (typeof msg.id === 'string' || typeof msg.id === 'number') ? msg.id : null
    return fail(id, -32600, 'Invalid request')
  }
  if (!('id' in msg)) return null
  const id = typeof msg.id === 'string' || typeof msg.id === 'number' ? msg.id : null
  const params = isRecord(msg.params) ? msg.params : {}
  switch (msg.method) {
    case 'initialize': {
      const asked = typeof params.protocolVersion === 'string' ? params.protocolVersion : DEFAULT_PROTOCOL
      return reply(id, { protocolVersion: asked, capabilities: { tools: {} }, serverInfo: SERVER_INFO })
    }
    case 'ping':
      return reply(id, {})
    case 'tools/list':
      return reply(id, { tools: toolList() })
    case 'tools/call': {
      if (typeof params.name !== 'string') return fail(id, -32602, 'Missing tool name')
      const args = isRecord(params.arguments) ? params.arguments : {}
      return reply(id, await callTool(params.name, args))
    }
    default:
      return fail(id, -32601, `Method not found: ${msg.method}`)
  }
}
