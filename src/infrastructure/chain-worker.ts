// The effect worker's entry point. It runs effect chains off the page; see chain-protocol.ts.

import { serveChain, type ChainPort } from './chain-protocol.ts'

serveChain(globalThis as unknown as ChainPort)
