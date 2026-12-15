// ST: which header carries the Payment credential, and how many (SYS-116..118). No network, no funds.
// Manual test cases: ../../../tests/TC-ST-TRON-method.md (TC-ST-008, TC-ST-009)
import { afterEach, describe, expect, test } from 'vitest'
import { startServer, type ServerOptions, type TestServer } from '../../src/server.js'
import { createClientMethod, getChallenge } from '../../src/client.js'
import { chainId, recipient, simulatedTransport, token } from '../../src/sim.js'
import { paymentSchemes } from '../../src/binding.js'
import { onlyChallenge, paymentChallenges, receipt } from '../../src/wire.js'
import { ClientMppx } from '../../src/sdk.js'

const servers: TestServer[] = []
afterEach(async () => { await Promise.all(servers.splice(0).map(s => s.close())) })

async function setup(extra: Partial<ServerOptions> = {}) {
  const sim = simulatedTransport()
  const server = await startServer({ transport: sim.transport, currency: token, recipient, amount: '1000000',
    confirmation: { timeoutMs: 50, pollIntervalMs: 1 }, ...extra })
  servers.push(server)
  const method = createClientMethod({ transport: sim.transport, chainId, currency: token, recipients: [recipient], maxAtomicAmount: '1000000' })
  return { sim, server, method }
}

describe('Client credential field (ST)', () => {
  const variants: Array<[string, string, Partial<ServerOptions>, ((h: string) => string) | undefined]> = [
    ['A', 'default field (Authorization)', {}, undefined],
    ['B', 'header=Payment-Authorization', { mppx: { requiresAuth: true } }, undefined],
    ['C', 'unsupported header value', { mppx: { requiresAuth: true } }, h => h.replace('header="Payment-Authorization"', 'header="X-Payment"')],
  ]
  for (const [variant, label, options, rewrite] of variants) {
    // Automates: TC-ST-008
    test(`TC-ST-008 variant ${variant} client sends one credential in the selected field: ${label}`, async () => {
      const { sim, server, method } = await setup(options)
      const sent: Headers[] = []
      const recorder = async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init)
        sent.push(new Headers(request.headers))
        const response = await fetch(request)
        const challenge = response.headers.get('www-authenticate')
        if (!rewrite || response.status !== 402 || !challenge) return response
        return new Response(response.body, { status: 402, headers: { ...Object.fromEntries(response.headers), 'www-authenticate': rewrite(challenge) } })
      }
      const client = ClientMppx.create({ methods: [method], polyfill: false, fetch: recorder as typeof fetch })
      await client.fetch(server.resourceUrl).catch(() => undefined)
      const retries = sent.slice(1)
      const carrying = (name: string) => retries.filter(h => paymentSchemes(h.get(name)) > 0)
      if (variant === 'A') {
        expect.soft(retries.length, 'a retry was sent').toBeGreaterThan(0)
        expect.soft(retries.map(h => paymentSchemes(h.get('authorization'))), 'step 3: exactly one Authorization: Payment credential').toEqual([1])
        expect.soft(carrying('payment-authorization').length, 'step 3: no Payment-Authorization header').toBe(0)
      } else if (variant === 'B') {
        expect.soft(retries.length, 'a retry was sent').toBeGreaterThan(0)
        // The client may retry more than once when the server does not accept the credential (issue 07);
        // every retry must use the selected field.
        expect.soft(retries.map(h => paymentSchemes(h.get('payment-authorization'))).every(n => n === 1), 'step 3: each retry carries exactly one Payment-Authorization: Payment credential').toBe(true)
        expect.soft(carrying('authorization').length, 'step 3: Authorization carries no Payment credential').toBe(0)
      } else {
        const anyHeader = retries.flatMap(h => [...h.entries()]).filter(([, v]) => paymentSchemes(v) > 0).map(([k]) => k)
        expect.soft(anyHeader, 'step 3: no Payment credential in any header').toEqual([])
        expect.soft(sim.counters.broadcasts, 'nothing broadcast').toBe(0)
      }
    })
  }
})

describe('Server credential field (ST)', () => {
  // Automates: TC-ST-009
  test('TC-ST-009 server accepts a credential only from the selected field, once', async () => {
    const plain = await setup()
    const selected = await setup({ mppx: { requiresAuth: true } })
    for (const [label, s] of [['default route', plain], ['Payment-Authorization route', selected]] as const) {
      const headers = paymentChallenges(await fetch(s.server.resourceUrl)).map(c => c.params.header)
      expect.soft(headers.every(h => h === undefined || h === 'Payment-Authorization'), `step 1: ${label}: no other header value`).toBe(true)
    }

    // Step 2: Payment-Authorization route, valid credential sent in Authorization.
    {
      const { challenge } = await getChallenge(selected.server.resourceUrl, selected.method)
      const credential = await selected.method.createCredential({ challenge: challenge! })
      const response = await fetch(selected.server.resourceUrl, { headers: { authorization: credential } })
      expect.soft(response.status, 'step 2: credential in Authorization does not satisfy a Payment-Authorization challenge').toBe(402)
      expect.soft(receipt(response), 'step 2: no Payment-Receipt').toBeUndefined()
      expect.soft(selected.sim.counters.broadcasts, 'step 5 after step 2: nothing broadcast').toBe(0)
      expect.soft(selected.server.handlerCalls(), 'step 5 after step 2: handler did not run').toBe(0)
    }
    // Step 3: default route, valid credential sent in Payment-Authorization.
    {
      const { challenge } = await getChallenge(plain.server.resourceUrl, plain.method)
      const credential = await plain.method.createCredential({ challenge: challenge! })
      const response = await fetch(plain.server.resourceUrl, { headers: { 'payment-authorization': credential } })
      expect.soft(response.status, 'step 3: credential in Payment-Authorization does not satisfy a default challenge').toBe(402)
      expect.soft(receipt(response), 'step 3: no Payment-Receipt').toBeUndefined()
      expect.soft(plain.sim.counters.broadcasts, 'step 5 after step 3: nothing broadcast').toBe(0)
      expect.soft(plain.server.handlerCalls(), 'step 5 after step 3: handler did not run').toBe(0)
    }
    // Step 4: default route, two valid credentials in one request.
    {
      const credentials = []
      for (let i = 0; i < 2; i++) {
        const { challenge } = await getChallenge(plain.server.resourceUrl, plain.method)
        credentials.push(await plain.method.createCredential({ challenge: challenge! }))
      }
      const response = await fetch(plain.server.resourceUrl, { headers: { authorization: credentials.join(', ') } })
      expect.soft(response.status, 'step 4: two Payment credentials get 400 (SHOULD)').toBe(400)
      expect.soft(plain.sim.counters.broadcasts, 'step 5 after step 4: nothing settled').toBe(0)
    }
  })
})
