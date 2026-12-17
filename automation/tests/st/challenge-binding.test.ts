// ST: challenge encoding, binding and echo (SYS-105, 108..112). No network, no funds.
// Manual test cases: ../../../tests/TC-ST-TRON-method.md (TC-ST-005, TC-ST-006, TC-ST-007)
import { afterEach, describe, expect, test } from 'vitest'
import { Challenge } from 'mppx'
import { startServer, TEST_SECRET, type ServerOptions, type TestServer } from '../../src/server.js'
import { createClientMethod, getChallenge } from '../../src/client.js'
import { chainId, recipient, simulatedTransport, token } from '../../src/sim.js'
import { b64url, challengeId, decodePaymentValue, encodePaymentValue, fromB64url, HMAC_VECTORS as V, jcs } from '../../src/binding.js'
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

const later = (ms: number) => new Date(Date.now() + ms).toISOString()

describe('Challenge encoding and binding (ST)', () => {
  // Automates: TC-ST-005
  test('TC-ST-005 vectors: the SDK challenge id matches the published HMAC vectors', () => {
    expect(challengeId(V.secret, V.fields), 'independent HMAC reproduces the legacy vector').toBe(V.ids.legacy)
    const base = { realm: V.fields.realm, method: V.fields.method, intent: V.fields.intent, request: V.requestObject, secretKey: V.secret }
    expect.soft(Challenge.from(base as any).id, 'neither header nor opaque').toBe(V.ids.legacy)
    expect.soft(Challenge.from({ ...base, header: 'Payment-Authorization' } as any).id, 'header only').toBe(V.ids.header)
    const withOpaque = Challenge.from({ ...base, header: 'Payment-Authorization', meta: V.opaqueObject } as any)
    expect.soft(withOpaque.opaque, 'opaque encoding').toBe(V.opaque)
    expect.soft(withOpaque.id, 'header and opaque').toBe(V.ids.headerOpaque)
  })

  // mppx adds an opaque with a fresh _mppx_nonce to every challenge, so a server-issued challenge always
  // has opaque; the "neither header nor opaque" layout is checked with the vectors above.
  const variants: Array<[string, string, Partial<ServerOptions>]> = [
    ['A', 'no header (opaque is the mppx nonce)', {}],
    ['B', 'header (opaque is the mppx nonce)', { mppx: { requiresAuth: true } }],
    ['C', 'header and route opaque', { mppx: { requiresAuth: true }, route: { meta: { order: 'o-1', ref: 'x y/z' } } }],
  ]
  for (const [variant, label, options] of variants) {
    // Automates: TC-ST-005
    test(`TC-ST-005 variant ${variant} challenge encoding and binding: ${label}`, async () => {
      const { server } = await setup(options)
      const { params } = onlyChallenge(await fetch(server.resourceUrl))
      const request = JSON.parse(fromB64url(params.request!))
      expect.soft(params.request, 'step 2: request is unpadded base64url').toMatch(/^[A-Za-z0-9_-]+$/)
      expect.soft(fromB64url(params.request!), 'step 2: request JSON is in JCS form').toBe(jcs(request))
      if (variant === 'A') expect.soft(params.header, 'no header auth-param').toBeUndefined()
      else expect.soft(params.header, 'header auth-param').toBe('Payment-Authorization')
      if (params.opaque !== undefined) {
        const opaque = JSON.parse(fromB64url(params.opaque))
        expect.soft(params.opaque, 'step 2: opaque is unpadded base64url').toMatch(/^[A-Za-z0-9_-]+$/)
        expect.soft(fromB64url(params.opaque), 'step 2: opaque JSON is in JCS form').toBe(jcs(opaque))
        expect.soft(Object.values(opaque).every(v => typeof v === 'string'), 'step 2: opaque is a flat string-to-string map').toBe(true)
      }
      if (variant === 'C') expect.soft(params.opaque && JSON.parse(fromB64url(params.opaque)), 'step 2: opaque carries the route values').toMatchObject({ order: 'o-1', ref: 'x y/z' })
      expect.soft(params.id, 'step 3: id = HMAC over the bound fields (description not included)').toBe(challengeId(TEST_SECRET, params as any))
    })
  }

  // Automates: TC-ST-005
  test('TC-ST-005 variant D challenge encoding and binding: description is not bound, the request is', async () => {
    // Every issued challenge has a fresh opaque nonce, so two issued challenges never share an id; the
    // SDK's challenge function is called with the server secret and identical bound fields instead.
    const { server } = await setup()
    const { params, request } = onlyChallenge(await fetch(server.resourceUrl))
    const from = (extra: Record<string, unknown>) => Challenge.from({ realm: params.realm!, method: params.method!, intent: params.intent!,
      request, expires: params.expires!, opaque: params.opaque!, secretKey: TEST_SECRET, ...extra } as any).id
    expect.soft(from({}), 'same bound fields reproduce the issued id').toBe(params.id)
    expect.soft(from({ description: 'first' }), 'step 4: top-level description does not change the id').toBe(from({ description: 'second' }))
    expect.soft(from({ request: { ...request, description: 'first' } }), 'step 4: description inside the request changes the id')
      .not.toBe(from({ request: { ...request, description: 'second' } }))
  })
})

/** Change the echoed challenge (and payload) of a credential, re-encoded exactly as changed. */
function tamper(value: string, change: (c: { challenge: Record<string, any>; payload: Record<string, any> }) => void) {
  const credential = decodePaymentValue(value) as { challenge: Record<string, any>; payload: Record<string, any> }
  change(credential)
  return encodePaymentValue(credential)
}
const withRequest = (encoded: string, change: (r: Record<string, any>) => void) => {
  const r = JSON.parse(fromB64url(encoded)); change(r); return b64url(jcs(r))
}

describe('Server rejects a changed echoed challenge (ST)', () => {
  const changes: Array<[string, string, boolean, (c: { challenge: Record<string, any>; payload: Record<string, any> }) => void]> = [
    ['A', 'realm', false, c => { c.challenge.realm = 'other.example' }],
    ['B', 'method', false, c => { c.challenge.method = 'tempo' }],
    ['C', 'intent', false, c => { c.challenge.intent = 'session' }],
    ['D', 'request', false, c => { c.challenge.request = withRequest(c.challenge.request, r => { r.amount = '1' }) }],
    ['E', 'expires', false, c => { c.challenge.expires = later(600_000) }],
    ['F', 'digest (added; the server issues none)', false, c => { c.challenge.digest = `sha-256=${Buffer.alloc(32).toString('base64')}` }],
    ['G', 'opaque', false, c => { c.challenge.opaque = withRequest(c.challenge.opaque, o => { o.order = 'o-2' }) }],
    ['H', 'header added', false, c => { c.challenge.header = 'Payment-Authorization' }],
    ['I', 'description (not bound)', true, c => { c.challenge.description = 'changed description' }],
    ['J', 'unknown parameter and payload field added', true, c => { c.challenge.ext = '1'; c.payload.futureField = 'x' }],
  ]
  for (const [variant, label, accepted, change] of changes) {
    // Automates: TC-ST-006
    test(`TC-ST-006 variant ${variant} changed echoed challenge: ${label}`, async () => {
      // Default credential field: the SDK reads credentials only from Authorization (issue 07), so
      // Payment-Authorization would hide every binding check behind that bug.
      const { sim, server, method } = await setup({ route: { meta: { order: 'o-1' } } })
      const { response: first, challenge } = await getChallenge(server.resourceUrl, method)
      expect(first.status, 'step 1: 402 challenge').toBe(402)
      const credential = tamper(await method.createCredential({ challenge: challenge! }), change)
      const response = await fetch(server.resourceUrl, { headers: { authorization: credential } })
      if (accepted) {
        expect.soft(response.status, 'step 3: status').toBe(200)
        expect.soft(receipt(response)?.status, 'step 3: receipt status').toBe('success')
        expect.soft(sim.counters.broadcasts, 'step 4: broadcast count').toBe(1)
        expect.soft(server.handlerCalls(), 'step 4: handler ran once').toBe(1)
      } else {
        expect.soft(response.status, 'step 3: status').toBe(402)
        expect.soft(receipt(response), 'step 3: no Payment-Receipt').toBeUndefined()
        const fresh = paymentChallenges(response)
        expect.soft(fresh.length, 'step 3: fresh challenge').toBe(1)
        expect.soft(fresh[0]?.params.id, 'step 3: fresh challenge has a new id').not.toBe(challenge!.id)
        const body = await response.clone().json().catch(() => ({}))
        expect.soft(String(body.type ?? ''), 'step 3: problem type invalid-challenge (binding fails, SYS-703)').toMatch(/\/invalid-challenge$/)
        expect.soft(sim.counters.broadcasts, 'step 4: nothing broadcast').toBe(0)
        expect.soft(server.handlerCalls(), 'step 4: handler did not run').toBe(0)
      }
    })
  }
})

describe('Client echoes the challenge unchanged (ST)', () => {
  // Automates: TC-ST-007
  test('TC-ST-007 client echoes opaque and request unchanged and ignores unknown fields', async () => {
    const { sim, server, method } = await setup()
    const { params, request } = onlyChallenge(await fetch(server.resourceUrl))
    // A challenge as a newer server would issue it: extension fields in the request and methodDetails,
    // opaque, no methodDetails version; bound with this server's secret so the server can verify it.
    const extended = Challenge.from({ realm: params.realm!, method: params.method!, intent: params.intent!, expires: params.expires!,
      request: { ...request, futureField: 'x', methodDetails: { ...request.methodDetails, futureDetail: 'y' } },
      meta: { order: 'o-1', ref: 'x y/z' }, secretKey: TEST_SECRET } as any)
    const wwwAuthenticate = `${Challenge.serialize(extended)}, ext="1"`
    const sent: Array<Record<string, string>> = []
    const fetchThroughProxy = async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init)
      const headers = Object.fromEntries(request.headers)
      sent.push(headers)
      if (sent.length === 1) return new Response(null, { status: 402, headers: { 'www-authenticate': wwwAuthenticate, 'cache-control': 'no-store' } })
      return fetch(request)
    }
    const client = ClientMppx.create({ methods: [method], polyfill: false, fetch: fetchThroughProxy as typeof fetch })
    const response = await client.fetch(server.resourceUrl).catch((e: unknown) => e as Error)
    expect.soft(response instanceof Response ? response.status : String(response), 'step 2: status').toBe(200)
    if (response instanceof Response) expect.soft(receipt(response)?.status, 'step 2: receipt status').toBe('success')
    const retry = sent[1]?.authorization
    expect(retry, 'step 2: the client created and sent a credential').toBeDefined()
    const echoed = decodePaymentValue(retry!).challenge
    const wire = onlyChallenge(new Response(null, { status: 402, headers: { 'www-authenticate': wwwAuthenticate } })).params
    expect.soft(echoed.opaque, 'step 3: opaque byte-identical').toBe(wire.opaque)
    expect.soft(echoed.request, 'step 3: request byte-identical (unknown fields kept)').toBe(wire.request)
    for (const field of ['id', 'realm', 'method', 'intent', 'expires'] as const)
      expect.soft(echoed[field], `step 3: ${field} echoed`).toBe(wire[field])
    expect.soft(sim.counters.broadcasts, 'broadcast count').toBe(1)
  })
})
