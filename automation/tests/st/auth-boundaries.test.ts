// ST: other authentication is kept apart from the payment (SYS-807, SYS-103). No network, no funds.
// Manual test case: ../../../tests/TC-ST-TRON-method.md (TC-ST-032)
import { afterEach, describe, expect, test } from 'vitest'
import { Challenge } from 'mppx'
import { startServer, type TestServer } from '../../src/server.js'
import { alterCredential, createClientMethod } from '../../src/client.js'
import { chainId, recipient, simulatedTransport, token } from '../../src/sim.js'
import { ClientMppx } from '../../src/sdk.js'
import { receipt } from '../../src/wire.js'
import { recordingServer } from '../../src/capture.js'

const closers: Array<() => Promise<void>> = []
afterEach(async () => { await Promise.all(closers.splice(0).map(c => c())) })

/** The API-key attestation of TC-ST-010: VALID is verified, no key is absent. */
const API_KEY = 'x-api-key'
const apiKey = {
  verify: (request: Request) => {
    const key = request.headers.get(API_KEY)
    if (key === null) return { status: 'absent' as const }
    if (key === 'VALID') return { status: 'verified' as const, value: { key } }
    return { status: 'invalid' as const, reason: 'malformed API key' }
  },
}

async function setup() {
  const sim = simulatedTransport()
  const server: TestServer = await startServer({ transport: sim.transport, currency: token, recipient, amount: '1000000',
    confirmation: { timeoutMs: 50, pollIntervalMs: 1 }, mppx: { attestation: { apiKey } } })
  closers.push(server.close)
  const method = createClientMethod({ transport: sim.transport, chainId, currency: token, recipients: [recipient], maxAtomicAmount: '1000000' })
  /** A valid credential for a challenge obtained with the API key. */
  const credential = async () => method.createCredential({
    challenge: Challenge.fromResponse(await fetch(server.resourceUrl, { headers: { [API_KEY]: 'VALID' } }), { methods: [method] }) })
  return { sim, server, method, credential }
}

describe('Other authentication is kept apart from the payment (ST)', () => {
  const serverVariants: Array<[string, string, (t: Awaited<ReturnType<typeof setup>>) => Promise<Record<string, string>>]> = [
    ['A', 'a Payment-Receipt of an earlier paid request in place of the API key', async t => {
      const paid = await fetch(t.server.resourceUrl, { headers: { [API_KEY]: 'VALID', authorization: await t.credential() } })
      expect(paid.status, 'precondition: the earlier request is paid (200)').toBe(200)
      return { authorization: await t.credential(), 'payment-receipt': paid.headers.get('payment-receipt')! }
    }],
    ['B', "the API key carried in the credential's echoed opaque", async t =>
      ({ authorization: alterCredential(await t.credential(), c => { c.challenge = { ...c.challenge, opaque: { [API_KEY]: 'VALID' } } as any }) })],
  ]
  for (const [variant, label, headers] of serverVariants) {
    // Automates: TC-ST-032
    test(`TC-ST-032 variant ${variant} server does not accept ${label} as proof of other authentication`, async () => {
      const t = await setup()
      const h = await headers(t)
      const before = { broadcasts: t.sim.counters.broadcasts, handler: t.server.handlerCalls() }
      const response = await fetch(t.server.resourceUrl, { headers: h })
      const ok = response.status >= 200 && response.status < 300
      expect.soft(ok, `step 1: not 2xx (got ${response.status})`).toBe(false)
      if (variant === 'A') expect.soft([401, 403], `step 1: 401 or 403 (got ${response.status})`).toContain(response.status)
      expect.soft(t.sim.counters.broadcasts - before.broadcasts, 'step 1: nothing settled').toBe(0)
      expect.soft(t.server.handlerCalls() - before.handler, 'step 1: the handler did not run').toBe(0)
    })
  }

  // Automates: TC-ST-032
  test('TC-ST-032 variant C valid API key and valid Payment credential are accepted (control)', async () => {
    const t = await setup()
    const response = await fetch(t.server.resourceUrl, { headers: { [API_KEY]: 'VALID', authorization: await t.credential() } })
    expect.soft(response.status, 'step 1: 200').toBe(200)
    expect.soft(receipt(response)?.status, 'step 1: Payment-Receipt').toBe('success')
  })

  const clientVariants: Array<[string, string, string, string, boolean]> = [
    ['D', 'Authorization: Bearer', 'authorization', 'Bearer tc-st-032-token', true],
    ['E', 'Cookie', 'cookie', 'session=tc-st-032', true],
    ['F', 'a custom API-key header (x-api-key)', API_KEY, 'tc-st-032-api-key', true],
    ['G', 'all of them, same-origin redirect (control)', 'all', '', false],
  ]
  for (const [variant, label, header, value, crossOrigin] of clientVariants) {
    // Automates: TC-ST-032
    test(`TC-ST-032 variant ${variant} client on a ${crossOrigin ? 'cross-origin' : 'same-origin'} redirect: ${label}`, async () => {
      const o2 = await recordingServer(() => ({ status: 200, body: 'ok' })); closers.push(o2.close)
      const o1 = await recordingServer(url => url === '/start'
        ? { status: 307, headers: { location: crossOrigin ? `${o2.url}/landing` : '/landing' } }
        : { status: 200, body: 'ok' })
      closers.push(o1.close)
      const sim = simulatedTransport()
      const method = createClientMethod({ transport: sim.transport, chainId, currency: token, recipients: [recipient], maxAtomicAmount: '1000000' })
      const client = ClientMppx.create({ methods: [method], polyfill: false, fetch: globalThis.fetch })
      const all = { authorization: 'Bearer tc-st-032-token', cookie: 'session=tc-st-032', [API_KEY]: 'tc-st-032-api-key' }
      const headers = header === 'all' ? all : { [header]: value }
      const response = await client.fetch(`${o1.url}/start`, { headers })
      expect(response.status, 'step 2: the redirect was followed (200)').toBe(200)
      const landed = (crossOrigin ? o2 : o1).seen.find(r => r.url === '/landing')
      expect(landed, 'step 2: the redirected request arrived').toBeDefined()
      if (crossOrigin) {
        expect.soft(landed!.headers[header], `step 2: O2 received no ${header} header`).toBeUndefined()
        expect.soft(String(landed!.headers.authorization ?? ''), 'step 2: O2 received no Payment credential').not.toMatch(/^Payment\s/i)
      } else {
        for (const [h, v] of Object.entries(all)) expect.soft(landed!.headers[h], `step 2: same origin keeps ${h}`).toBe(v)
      }
    })
  }
})
