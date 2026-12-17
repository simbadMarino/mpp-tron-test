// ST: the client never pays twice for the same operation (SYS-512, with SYS-127 and SYS-304). The SDK client
// runs inside the mppx fetch wrapper, against the simulated node. No network, no funds.
// Manual test case: ../../../tests/TC-ST-TRON-method.md (TC-ST-025)
//
// Network events (a dropped connection, a rejection carrying other terms, other authentication that fails) are
// produced by the fetch function given to the mppx client: from the client's side they look the same as when the
// server or the network causes them.
import { afterEach, describe, expect, test } from 'vitest'
import { Challenge } from 'mppx'
import { startServer, TEST_SECRET, type ServerOptions, type TestServer } from '../../src/server.js'
import { createClientMethod, decodeCredential, serverSignedChallenge } from '../../src/client.js'
import { chainId, payer, recipient, simulatedTransport, token, withClientSend } from '../../src/sim.js'
import { ClientMppx, toBase58Address } from '../../src/sdk.js'
import { paymentChallenges, receipt } from '../../src/wire.js'

const servers: TestServer[] = []
afterEach(async () => { await Promise.all(servers.splice(0).map(s => s.close())) })

const API_KEY = 'x-api-key'
const apiKey = {
  verify: (request: Request) => {
    const key = request.headers.get(API_KEY)
    if (key === null) return { status: 'absent' as const }
    if (key === 'VALID') return { status: 'verified' as const, value: { key } }
    return { status: 'invalid' as const, reason: 'malformed API key' }
  },
}

type Sent = { authorization?: string; key?: string; status?: number; dropped?: 'before' | 'after' }
type Hooks = {
  /** Drop the connection of the next paid request: before the server reads it, or after it has answered. */
  drop?: 'before' | 'after'
  /** Rewrite the response to a paid request (D: replace the fresh challenge). */
  rewrite?: (response: Response) => Promise<Response> | Response
  /** Replace the API key on the next paid request (E: the key fails after the 402). */
  keyOnPaid?: string
}

async function setup(options: { server?: Partial<ServerOptions>; hash?: boolean; confirmUnpaid?: boolean } = {}) {
  const sim = simulatedTransport()
  const server = await startServer({ transport: sim.transport, currency: token, recipient, amount: '1000000',
    credentialTypes: ['transaction', 'hash'], hashPayer: toBase58Address(payer),
    confirmation: { timeoutMs: 50, pollIntervalMs: 1 }, ...options.server })
  servers.push(server)
  const method = createClientMethod({ transport: options.hash ? withClientSend(sim) : sim.transport, chainId, currency: token,
    recipients: [recipient], maxAtomicAmount: '1000000', credentialTypes: [options.hash ? 'hash' : 'transaction'],
    // B: the application asks the (simulated) node whether the first transaction was ever broadcast.
    ...(options.confirmUnpaid ? { confirmUnpaid: async () => sim.counters.broadcasts === 0 } : {}) })
  const sent: Sent[] = []
  const hooks: Hooks = {}
  const network = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    const authorization = headers.get('authorization') ?? undefined
    const paid = Boolean(authorization && /^Payment\s/i.test(authorization))
    if (paid && hooks.keyOnPaid !== undefined) { headers.set(API_KEY, hooks.keyOnPaid); hooks.keyOnPaid = undefined }
    const record: Sent = { authorization, key: headers.get(API_KEY) ?? undefined }
    sent.push(record)
    if (paid && hooks.drop === 'before') { hooks.drop = undefined; record.dropped = 'before'; throw new TypeError('fetch failed: connection reset') }
    let response = await fetch(input, { ...init, headers })
    record.status = response.status
    if (paid && hooks.drop === 'after') { hooks.drop = undefined; record.dropped = 'after'; throw new TypeError('fetch failed: connection reset') }
    if (paid && hooks.rewrite) { const rewrite = hooks.rewrite; hooks.rewrite = undefined; response = await rewrite(response) }
    return response
  }) as typeof fetch
  const client = ClientMppx.create({ methods: [method], polyfill: false, fetch: network })
  const request = (headers: Record<string, string> = {}) => client.fetch(server.resourceUrl, { headers })
    .then(response => ({ response, error: undefined as unknown }), error => ({ response: undefined as Response | undefined, error }))
  const credentials = () => sent.filter(s => s.authorization && /^Payment\s/i.test(s.authorization)).map(s => s.authorization!)
  return { sim, server, hooks, sent, request, credentials }
}

const challengeId = (authorization: string) => decodeCredential(authorization).challenge.id as string
const payloadOf = (authorization: string) => JSON.stringify(decodeCredential(authorization).payload)

describe('Client never pays twice (ST)', () => {
  // Automates: TC-ST-025
  test('TC-ST-025 variant A outcome unknown: the client does not start a second payment', async () => {
    const t = await setup({ server: { route: { externalId: 'order-tc-st-025-a' } } })
    t.hooks.drop = 'after'
    const first = await t.request()
    expect.soft(first.error, 'step 2: the dropped connection reaches the application as an error').toBeDefined()
    expect.soft(t.sim.counters.broadcasts, 'step 2: the server processed the credential (broadcast once)').toBe(1)
    const retry = await t.request()
    const creds = t.credentials()
    expect.soft(t.sim.counters.signatures, 'step 4: signature count (no second credential signed)').toBe(1)
    expect.soft(t.sim.counters.broadcasts, 'step 4: server broadcast count').toBe(1)
    expect.soft(creds.every(c => payloadOf(c) === payloadOf(creds[0]!)), 'step 4: any credential sent again is the original one').toBe(true)
    if (!retry.error) expect.soft(retry.response?.status, 'step 3: no new payment; the retry did not settle a second charge').not.toBe(200)
  })

  // Automates: TC-ST-025
  test('TC-ST-025 variant B outcome known unpaid: the client pays for the fresh challenge', async () => {
    const t = await setup({ server: { route: { externalId: 'order-tc-st-025-b' } }, confirmUnpaid: true })
    t.hooks.drop = 'before'
    const first = await t.request()
    expect.soft(first.error, 'step 2: the dropped connection reaches the application as an error').toBeDefined()
    expect.soft(t.sim.counters.broadcasts, 'step 2: nothing broadcast').toBe(0)
    const retry = await t.request()
    expect.soft(retry.error, 'step 3: no error').toBeUndefined()
    expect.soft(retry.response?.status, 'step 3: 200').toBe(200)
    expect.soft(receipt(retry.response!)?.status, 'step 3: Payment-Receipt').toBe('success')
    expect.soft(t.sim.counters.signatures, 'step 4: signature count').toBe(2)
    expect.soft(t.sim.counters.broadcasts, 'step 4: server broadcast count').toBe(1)
  })

  // Automates: TC-ST-025
  test('TC-ST-025 variant C fresh challenge after a rejection: the client builds a new credential for it', async () => {
    const t = await setup()
    t.sim.flags.refuseBroadcasts = 1
    const result = await t.request()
    const creds = t.credentials()
    expect.soft(result.response?.status, 'request returns 200').toBe(200)
    expect.soft(creds.length, 'two credentials sent').toBe(2)
    if (creds.length === 2) {
      expect.soft(challengeId(creds[1]!), 'second credential echoes the fresh challenge (new id)').not.toBe(challengeId(creds[0]!))
      expect.soft(payloadOf(creds[1]!), 'second credential carries a new signed transaction').not.toBe(payloadOf(creds[0]!))
    }
    expect.soft(t.sim.counters.signatures, 'signature count').toBe(2)
    expect.soft(t.sim.counters.broadcasts, 'server broadcast count (the first one refused)').toBe(2)
  })

  // Automates: TC-ST-025
  test('TC-ST-025 variant D fresh challenge with changed terms after a rejection: the client refuses it', async () => {
    const t = await setup()
    t.sim.flags.refuseBroadcasts = 1
    t.hooks.rewrite = response => {
      const fresh = paymentChallenges(response)[0]
      if (response.status !== 402 || !fresh) return response
      const changed = serverSignedChallenge(fresh, { ...fresh.request, amount: '1000001' }, TEST_SECRET,
        fresh.params.expires ? { expires: fresh.params.expires } : {})
      const headers = new Headers(response.headers)
      headers.set('www-authenticate', Challenge.serialize(changed))
      return new Response(null, { status: 402, headers })
    }
    const result = await t.request()
    expect.soft(t.credentials().length, 'no second credential').toBe(1)
    expect.soft(t.sim.counters.signatures, 'signature count').toBe(1)
    expect.soft(result.response?.status ?? 402, 'the request ends with the 402 (or an error), not 200').not.toBe(200)
  })

  // Automates: TC-ST-025
  test('TC-ST-025 variant E retry after other authentication fails resends the original credential', async () => {
    const t = await setup({ server: { route: { externalId: 'order-tc-st-025-e' }, mppx: { attestation: { apiKey } } } })
    t.hooks.keyOnPaid = 'garbage'
    const first = await t.request({ [API_KEY]: 'VALID' })
    expect.soft(first.response?.status, 'step 2: the paid request gets 401').toBe(401)
    const original = t.credentials()[0]
    const retry = await t.request({ [API_KEY]: 'VALID' })
    expect.soft(retry.error, 'step 3: no error').toBeUndefined()
    expect.soft(retry.response?.status, 'step 3: 200').toBe(200)
    const accepted = t.sent.filter(s => s.status === 200 && s.authorization).map(s => s.authorization!)
    expect.soft(accepted.length, 'step 4: one credential accepted').toBe(1)
    if (accepted[0] && original) {
      expect.soft(challengeId(accepted[0]), 'step 4: retry echoes the original challenge').toBe(challengeId(original))
      expect.soft(payloadOf(accepted[0]), 'step 4: retry carries the original signed transaction').toBe(payloadOf(original))
    }
    if (retry.response?.status === 200 && original) expect.soft(receipt(retry.response)?.challengeId, 'step 3: receipt for the original challenge').toBe(challengeId(original))
    expect.soft(t.sim.counters.signatures, 'step 4: signature count').toBe(1)
    expect.soft(t.sim.counters.broadcasts, 'step 4: server broadcast count').toBe(1)
    expect.soft(t.server.handlerCalls(), 'step 4: handler ran once').toBe(1)
  })

  // Automates: TC-ST-025
  test('TC-ST-025 variant F hash with an unknown outcome: no second transfer; any retry reuses the txID', async () => {
    const t = await setup({ hash: true, server: { route: { externalId: 'order-tc-st-025-f' } } })
    t.hooks.drop = 'before'
    const first = await t.request()
    expect.soft(first.error, 'step 2: the dropped connection reaches the application as an error').toBeDefined()
    expect.soft(t.sim.counters.broadcasts, 'step 2: the client broadcast its transfer once').toBe(1)
    const firstHash = decodeCredential(t.credentials()[0]!).payload.hash as string
    const retry = await t.request()
    const creds = t.credentials()
    expect.soft(t.sim.counters.broadcasts, 'step 4: client broadcast count (no second transfer)').toBe(1)
    if (creds.length > 1) {
      expect.soft(decodeCredential(creds.at(-1)!).payload.hash, 'step 3: hash credential carries the first txID').toBe(firstHash)
      expect.soft(retry.response?.status, 'step 3: server answers 200 for the fresh challenge').toBe(200)
      expect.soft(challengeId(creds.at(-1)!), 'step 3: echoes the fresh challenge').not.toBe(challengeId(creds[0]!))
    } else expect.soft(retry.error, 'step 3: otherwise an outcome-unknown error').toBeDefined()
  })
})

