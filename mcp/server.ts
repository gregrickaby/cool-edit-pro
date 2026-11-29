// Runs the MCP server on stdin and stdout. Logs go to stderr, since stdout carries only protocol messages.
import { createInterface } from 'node:readline'
import { handleLine } from './protocol.ts'

const internalError = JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal error' } })

for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  if (line.trim() === '') continue
  let out: string | null
  try {
    out = await handleLine(line)
  } catch (e) {
    process.stderr.write(`${String(e)}\n`)
    out = internalError
  }
  if (out !== null) process.stdout.write(out + '\n')
}
