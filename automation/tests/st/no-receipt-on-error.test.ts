// ST: no Payment-Receipt on any non-2xx response (SYS-602). No network, no funds.
// Manual test case: ../../../tests/TC-ST-TRON-method.md (TC-ST-026)
import { afterEach, describe, expect, test, vi } from 'vitest'
import { Challenge } from 'mppx'
import { startServer, type ServerOptions, type TestServer } from '../../src/server.js'
import { alterCredential, createClientMethod, getChallenge, rawCredential, sourceDid } from '../../src/client.js'
import { chainId, payer, recipient, signedTransaction, simulatedTransport, testAddress, token, transferData } from '../../src/sim.js'
import { toBase58Address } from '../../src/sdk.js'
import { receipt } from '../../src/wire.js'

const servers: TestServer[] = []
afterEach(async () => { vi.useRealTimers(); await Promise.all(servers.splice(0).map(s => s.close())) })

const API_KEY = 'x-api-key'
const apiKey = {
  verify: (request: Request) => {
    const key = request.headers.get(API_KEY)
    if (key === null) return { status: 'absent' as const }
    if (key === 'VALID') return { status: 'verified' as const, value: { key } }
    if (key === 'DENIED') return { status: 'unverified' as const, reason: 'denied by access policy' }
    return { status: 'invalid' as const, reason: 'malformed API key' }
  },
}

async function setup(extra: Partial<ServerOptions> = {}, transport?: (sim: ReturnType<typeof simulatedTransport>) => ServerOptions['transport']) {
  const sim = simulatedTransport()
  const server = await startServer({ transport: transport ? transport(sim) : sim.transport, currency: token, recipient, amount: '1000000',
    confirmation: { timeoutMs: 50, pollIntervalMs: 1 }, ...extra })
  servers.push(server)
  const method = createClientMethod({ transport: sim.transport, chainId, currency: token, recipients: [recipient], maxAtomicAmount: '1000000' })
  /** A 402 challenge (with optional headers) and a valid credential for it. */
  const pay = async (headers: Record<string, string> = {}) => {
    const first = await fetch(server.resourceUrl, { headers })
    const challenge = Challenge.fromResponse(first, { methods: [method] })
    return { challenge, credential: await method.createCredential({ challenge }) }
  }
  return { sim, server, method, pay }
}

/** A transaction credential built by hand for the challenge: transfer of `amount` to `to`. */
async function handBuilt(challenge: Challenge.Challenge, to = recipient, amount = 1_000_000n) {
  const signature = await signedTransaction(token, transferData(to, amount), 9_000)
  return rawCredential(challenge, { type: 'transaction', signature }, sourceDid(chainId, toBase58Address(payer)))
}

const get = (url: string, headers: Record<string, string> = {}) => fetch(url, { headers })

type Case = { id: string; label: string; afterBroadcast?: boolean; run: () => Promise<{ response: Response; sim: ReturnType<typeof simulatedTransport>; server: TestServer }> }

const cases: Case[] = [
  { id: 'A', label: '400: two Payment credentials in one request', run: async () => {
    const t = await setup()
    const one = await t.pay(), two = await t.pay()
    return { ...t, response: await get(t.server.resourceUrl, { authorization: `${one.credential}, ${two.credential}` }) }
  } },
  { id: 'B', label: '401: valid credential with a malformed API key', run: async () => {
    const t = await setup({ mppx: { attestation: { apiKey } } })
    const { credential } = await t.pay({ [API_KEY]: 'VALID' })
    return { ...t, response: await get(t.server.resourceUrl, { authorization: credential, [API_KEY]: 'garbage' }) }
  } },
  { id: 'C', label: '403 before payment: authenticated, denied by policy', run: async () => {
    const t = await setup({ mppx: { attestation: { apiKey } } })
    return { ...t, response: await get(t.server.resourceUrl, { [API_KEY]: 'DENIED' }) }
  } },
  { id: 'D', label: '403 after settlement: the handler denies delivery', run: async () => {
    const t = await setup({ denyAfterPayment: { status: 403, body: { type: 'about:blank', title: 'Forbidden', status: 403, detail: 'Access denied by policy.' } } })
    const { credential } = await t.pay()
    return { ...t, response: await get(t.server.resourceUrl, { authorization: credential }) }
  } },
  { id: 'E', label: '410: valid credential for a removed resource', run: async () => {
    const t = await setup()
    const { credential } = await t.pay()
    t.server.setRemoved(true)
    return { ...t, response: await get(t.server.resourceUrl, { authorization: credential }) }
  } },
  { id: 'F', label: '402 invalid-challenge: echoed realm changed', run: async () => {
    const t = await setup()
    const { credential } = await t.pay()
    return { ...t, response: await get(t.server.resourceUrl, { authorization: alterCredential(credential, c => { c.challenge = { ...c.challenge, realm: 'other.example' } }) }) }
  } },
  { id: 'G', label: '402 malformed-credential: not base64url JSON', run: async () => {
    const t = await setup()
    await t.pay()
    return { ...t, response: await get(t.server.resourceUrl, { authorization: `Payment ${Buffer.from('this is not JSON').toString('base64url')}` }) }
  } },
  { id: 'H', label: '402 verification-failed: transfer to another recipient', run: async () => {
    const t = await setup()
    const { challenge } = await t.pay()
    return { ...t, response: await get(t.server.resourceUrl, { authorization: await handBuilt(challenge, testAddress('7')) }) }
  } },
  { id: 'I', label: '402 payment-insufficient: amount one base unit below', run: async () => {
    const t = await setup()
    const { challenge } = await t.pay()
    return { ...t, response: await get(t.server.resourceUrl, { authorization: await handBuilt(challenge, recipient, 999_999n) }) }
  } },
  { id: 'J', label: '402 payment-expired: the challenge has expired', run: async () => {
    const t = await setup()
    const { challenge } = await t.pay()
    // As TC-ST-028: only Date is faked, moved past the issued challenge's expires; the transaction is built after that.
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true })
    vi.setSystemTime(Date.parse(challenge.expires!) + 1_000)
    return { ...t, response: await get(t.server.resourceUrl, { authorization: await handBuilt(challenge) }) }
  } },
  { id: 'K', label: 'after the broadcast: every transaction-info query fails (RPC outage)', afterBroadcast: true, run: async () => {
    const t = await setup()
    const { credential } = await t.pay()
    t.sim.flags.rpcFailure = true
    return { ...t, response: await get(t.server.resourceUrl, { authorization: credential }) }
  } },
  { id: 'L', label: 'after the broadcast: never included, the confirmation timeout passes', afterBroadcast: true, run: async () => {
    const t = await setup()
    const { credential } = await t.pay()
    t.sim.flags.pending = true
    return { ...t, response: await get(t.server.resourceUrl, { authorization: credential }) }
  } },
  { id: 'M', label: 'before the broadcast: the node fails while the server checks its configuration', run: async () => {
    // skipReady: otherwise the failed startup check stops the server before it can answer a request.
    const t = await setup({ skipReady: true }, sim => ({ ...sim.transport, checkNetwork: async () => { throw new Error('simulated node outage') } }))
    return { ...t, response: await get(t.server.resourceUrl) }
  } },
]

describe('No Payment-Receipt on error responses (ST)', () => {
  for (const c of cases) {
    // Automates: TC-ST-026
    test(`TC-ST-026 variant ${c.id} no Payment-Receipt on a non-2xx response: ${c.label}`, async () => {
      const { response, sim, server } = await c.run()
      const text = await response.clone().text()
      expect(response.status >= 200 && response.status < 300, `the variant produces a non-2xx answer (got ${response.status}${c.id === 'A' ? '; two credentials accepted: SDK issue 10' : ''})`).toBe(false)
      expect.soft(response.headers.get('payment-receipt'), 'no Payment-Receipt header').toBeNull()
      expect.soft(receipt(response), 'no Payment-Receipt').toBeUndefined()
      expect.soft(response.headers.get('content-type') ?? '', 'error body is Problem Details (application/problem+json)').toMatch(/application\/problem\+json/)
      let body: Record<string, unknown> = {}
      try { body = JSON.parse(text) } catch { /* checked below */ }
      expect.soft(['type', 'title', 'status'].filter(k => body[k] === undefined), `Problem Details has type, title and status (${text.slice(0, 120)})`).toEqual([])
      if (c.afterBroadcast) {
        expect.soft(sim.counters.broadcasts, 'the transaction was broadcast').toBe(1)
        expect.soft(server.handlerCalls(), 'the handler did not run').toBe(0)
      }
    })
  }

  // Automates: TC-ST-026
  test('TC-ST-026 variant N a valid credential gets 200 with a Payment-Receipt (control)', async () => {
    const t = await setup()
    const { challenge } = await getChallenge(t.server.resourceUrl, t.method)
    const response = await get(t.server.resourceUrl, { authorization: await t.method.createCredential({ challenge: challenge! }) })
    expect.soft(response.status, '200').toBe(200)
    expect.soft(receipt(response)?.status, 'Payment-Receipt').toBe('success')
  })
})
