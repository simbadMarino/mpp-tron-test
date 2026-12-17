// Fault proxy for TC-SIT-025: sits between the SDK server and a real TRON node and forwards every call
// unchanged, except the one fault a variant turns on. It can replace the answer to one read (account
// permissions, a block by number) or hold a broadcast before forwarding it. The refusal itself always comes
// from the real node; the proxy only changes what the server reads, or when its broadcast leaves.
// Every wallet/broadcasttransaction is logged with the node's answer.
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { once } from 'node:events'
import { TronWeb } from 'tronweb'

export type BroadcastLog = { txID?: string; heldMs: number; result?: boolean; code?: string; message?: string }

export type Faults = {
  /** Answer wallet/getaccount and walletsolidity/getaccount for this address (Base58) with an owner permission holding only `ownerKey` (Base58). */
  account?: { address: string; ownerKey: string }
  /** Answer wallet/getblockbynum (any block but genesis) with a blockID whose bytes 8..16 are this hash (16 hex). */
  refBlockHash?: string
  /** Hold wallet/broadcasttransaction until this time (ms since epoch), then forward it. */
  holdBroadcastUntil?: number
}

export type FaultProxy = {
  url: string
  faults: Faults
  broadcasts: BroadcastLog[]
  close: () => Promise<void>
}

const hex41 = (address: string) => (address.startsWith('T') ? TronWeb.address.toHex(address) : address).toLowerCase()

/** Node answers carry a hex message; decode it when it is one. */
function decodeMessage(message?: string) {
  if (!message || !/^(?:[0-9a-fA-F]{2})+$/.test(message)) return message
  return Buffer.from(message, 'hex').toString('utf8')
}

async function readBody(req: IncomingMessage) {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString('utf8')
}

export async function startFaultProxy(upstream: string, apiKey?: string): Promise<FaultProxy> {
  const faults: Faults = {}
  const broadcasts: BroadcastLog[] = []
  const forward = async (path: string, method: string, body: string | undefined) => {
    const res = await fetch(`${upstream}${path}`, { method, body: method === 'GET' ? undefined : body,
      headers: { 'content-type': 'application/json', ...(apiKey ? { 'TRON-PRO-API-KEY': apiKey } : {}) } })
    return { status: res.status, text: await res.text() }
  }
  const server: Server = createServer(async (req, res) => {
    try {
      const path = req.url ?? '/'
      const body = await readBody(req)
      const json = () => { try { return body ? JSON.parse(body) : {} } catch { return {} } }
      if (path.startsWith('/wallet/broadcasttransaction')) {
        const started = Date.now()
        if (faults.holdBroadcastUntil && faults.holdBroadcastUntil > started) await new Promise(r => setTimeout(r, faults.holdBroadcastUntil! - started))
        const answer = await forward(path, req.method ?? 'POST', body)
        let parsed: { result?: boolean; code?: string; message?: string; txid?: string } = {}
        try { parsed = JSON.parse(answer.text) } catch { /* keep empty */ }
        broadcasts.push({ txID: json().txID ?? parsed.txid, heldMs: Date.now() - started, result: parsed.result, code: parsed.code, message: decodeMessage(parsed.message) })
        res.writeHead(answer.status, { 'content-type': 'application/json' }).end(answer.text)
        return
      }
      const answer = await forward(path, req.method ?? 'POST', body)
      let text = answer.text
      // TronWeb's getAccount (used by the SDK's permission check) reads the solidity node: walletsolidity/getaccount.
      if (faults.account && /^\/(wallet|walletsolidity)\/getaccount(\?|$)/.test(path)) {
        const asked = String(json().address ?? '')
        if (asked && hex41(asked) === hex41(faults.account.address)) {
          const account = JSON.parse(text)
          const key = account.visible || String(account.address ?? '').startsWith('T') ? faults.account.ownerKey : hex41(faults.account.ownerKey)
          account.owner_permission = { type: 0, permission_name: 'owner', threshold: 1, keys: [{ address: key, weight: 1 }] }
          delete account.active_permission
          text = JSON.stringify(account)
        }
      }
      if (faults.refBlockHash && path.startsWith('/wallet/getblockbynum') && Number(json().num) !== 0) {
        const block = JSON.parse(text)
        if (typeof block.blockID === 'string') block.blockID = `${block.blockID.slice(0, 16)}${faults.refBlockHash}${block.blockID.slice(32)}`
        text = JSON.stringify(block)
      }
      res.writeHead(answer.status, { 'content-type': 'application/json' }).end(text)
    } catch (error) {
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: String(error) }))
    }
  })
  // The held broadcast keeps a request open for a while; never let the proxy time it out.
  server.requestTimeout = 0
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Expected a TCP server.')
  return {
    url: `http://127.0.0.1:${address.port}`, faults, broadcasts,
    close: () => new Promise<void>((resolve, reject) => { server.close(e => e ? reject(e) : resolve()); server.closeAllConnections() }),
  }
}
