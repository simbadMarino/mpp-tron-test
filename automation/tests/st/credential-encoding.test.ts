// ST: credential encoding and malformed credentials (SYS-301, SYS-702). No network, no funds.
// Manual test case: ../../../tests/TC-ST-TRON-method.md (TC-ST-018)
import { afterEach, describe, expect, test } from 'vitest'
import { Challenge } from 'mppx'
import { startServer, type TestServer } from '../../src/server.js'
import { createClientMethod, getChallenge } from '../../src/client.js'
import { chainId, payer, permit2Simulation, recipient, simulatedTransport, token, withClientSend } from '../../src/sim.js'
import { paymentChallenges, problem, problemType, receipt } from '../../src/wire.js'
import { PERMIT2 } from '../../src/networks.js'
import { toBase58Address } from '../../src/sdk.js'

const servers: TestServer[] = []
afterEach(async () => { await Promise.all(servers.splice(0).map(s => s.close())) })
const track = (server: TestServer) => { servers.push(server); return server }
const base = { currency: token, recipient, amount: '1000000', confirmation: { timeoutMs: 50, pollIntervalMs: 1 } }
const clientBase = { chainId, currency: token, recipients: [recipient], maxAtomicAmount: '1000000' }

/** A credential produced by the SDK client for the given credential type. */
async function clientCredential(type: 'transaction' | 'hash' | 'permit2') {
  if (type === 'permit2') {
    const sim = permit2Simulation()
    const server = track(await startServer({ ...base, transport: sim.server, credentialTypes: ['permit2'], permit2: { spender: sim.spender },
      route: { methodDetails: { chainId, credentialTypes: ['permit2'], permit2Address: PERMIT2.nile, spender: sim.spender } } }))
    const method = createClientMethod({ ...clientBase, transport: sim.client, credentialTypes: ['permit2'], permit2: { spender: sim.spender } })
    return method.createCredential({ challenge: Challenge.fromResponse(await fetch(server.resourceUrl), { methods: [method] }) })
  }
  const sim = simulatedTransport()
  const server = track(await startServer({ ...base, transport: sim.transport, credentialTypes: [type],
    ...(type === 'hash' ? { hashPayer: toBase58Address(payer) } : {}) }))
  const method = createClientMethod({ ...clientBase, transport: type === 'hash' ? withClientSend(sim) : sim.transport, credentialTypes: [type] })
  return method.createCredential({ challenge: Challenge.fromResponse(await fetch(server.resourceUrl), { methods: [method] }) })
}

describe('Credential encoding (ST)', () => {
  for (const [variant, type] of [['A', 'transaction'], ['B', 'hash'], ['C', 'permit2']] as const) {
    // Automates: TC-ST-018
    test(`TC-ST-018 variant ${variant} client ${type} credential is Payment + base64url (no padding) of a JSON object`, async () => {
      const value = await clientCredential(type)
      const match = /^Payment +(.*)$/s.exec(value)
      expect(match, 'step 2: scheme "Payment" followed by one or more spaces').not.toBeNull()
      const encoded = match![1]!
      expect.soft(encoded, 'step 2: base64url alphabet only, no padding').toMatch(/^[A-Za-z0-9_-]+$/)
      const credential = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'))
      expect.soft(credential !== null && typeof credential === 'object' && !Array.isArray(credential), 'step 2: JSON object').toBe(true)
      expect.soft(typeof credential.challenge === 'object' && credential.challenge !== null && !Array.isArray(credential.challenge), 'step 2: challenge is an object').toBe(true)
      expect.soft(typeof credential.payload === 'object' && credential.payload !== null && !Array.isArray(credential.payload), 'step 2: payload is an object').toBe(true)
      if ('source' in credential) expect.soft(credential.source, 'step 2: source, when present, is a string').toBeTypeOf('string')
    })
  }
})

const b64url = (text: string) => Buffer.from(text, 'utf8').toString('base64url')
/** Re-encode the decoded credential JSON (optionally padded with spaces) until the predicate holds for its encoding. */
function encodeUntil(json: string, encode: (text: string) => string, ok: (encoded: string) => boolean) {
  for (let text = json; text.length < json.length + 8; text += ' ') { const encoded = encode(text); if (ok(encoded)) return encoded }
  throw new Error('Could not build the variant encoding.')
}

/** Each variant turns the JSON text of a valid transaction credential into the Authorization value to send. */
const malformed: Array<[string, string, (json: string) => string, string]> = [
  ['D', 'base64url with "=" padding', json => `Payment ${encodeUntil(json, b64url, e => e.length % 4 !== 0)}${'='.repeat((4 - encodeUntil(json, b64url, e => e.length % 4 !== 0).length % 4) % 4)}`, 'malformed-credential'],
  ['E', 'standard base64 alphabet', json => `Payment ${encodeUntil(json, t => Buffer.from(t, 'utf8').toString('base64').replace(/=+$/, ''), e => /[+/]/.test(e))}`, 'malformed-credential'],
  ['F', 'base64url of text that is not JSON', () => `Payment ${b64url('this is not JSON')}`, 'malformed-credential'],
  ['G', 'base64url of a JSON array', () => `Payment ${b64url('[]')}`, 'malformed-credential'],
  ['H', 'challenge missing', json => { const { challenge: _c, ...rest } = JSON.parse(json); return `Payment ${b64url(JSON.stringify(rest))}` }, 'malformed-credential'],
  ['I', 'challenge is a string', json => `Payment ${b64url(JSON.stringify({ ...JSON.parse(json), challenge: 'challenge' }))}`, 'malformed-credential'],
  ['J', 'payload missing', json => { const { payload: _p, ...rest } = JSON.parse(json); return `Payment ${b64url(JSON.stringify(rest))}` }, 'malformed-credential'],
  ['K', 'payload is a string', json => `Payment ${b64url(JSON.stringify({ ...JSON.parse(json), payload: 'payload' }))}`, 'malformed-credential'],
  ['L', 'payload.type unknown ("cheque")', json => { const c = JSON.parse(json); return `Payment ${b64url(JSON.stringify({ ...c, payload: { ...c.payload, type: 'cheque' } }))}` }, 'invalid-payload'],
]

describe('Server rejects malformed credentials (ST)', () => {
  async function setup() {
    const sim = simulatedTransport()
    // The echoed description carries "???": plain JSON text has no character that encodes to "+" or "/" in
    // standard base64, and "?" (0x3F) does, so variant E differs from base64url without changing the credential.
    const server = track(await startServer({ ...base, transport: sim.transport, route: { description: 'tc-st-018 ???' } }))
    const method = createClientMethod({ ...clientBase, transport: sim.transport })
    const { challenge } = await getChallenge(server.resourceUrl, method)
    const json = Buffer.from((await method.createCredential({ challenge: challenge! })).replace(/^Payment +/, ''), 'base64url').toString('utf8')
    return { sim, server, json }
  }

  for (const [variant, label, build, type] of malformed) {
    // Automates: TC-ST-018
    test(`TC-ST-018 variant ${variant} server answers ${type} for a credential with ${label}`, async () => {
      const { sim, server, json } = await setup()
      const response = await fetch(server.resourceUrl, { headers: { authorization: build(json) } })
      expect.soft(response.status, 'step 3: 402').toBe(402)
      expect.soft(paymentChallenges(response).length, 'step 3: fresh Payment challenge').toBe(1)
      expect.soft((await problem(response)).type, `step 3: problem type ${type} (SYS-702)`).toBe(problemType(type))
      expect.soft(receipt(response), 'step 3: no Payment-Receipt').toBeUndefined()
      expect.soft(sim.counters.broadcasts, 'step 4: nothing broadcast').toBe(0)
    })
  }

  // Automates: TC-ST-018
  test('TC-ST-018 variant M server accepts the valid credential with two spaces after "Payment" (control)', async () => {
    const { sim, server, json } = await setup()
    const response = await fetch(server.resourceUrl, { headers: { authorization: `Payment  ${b64url(json)}` } })
    expect.soft(response.status, 'step 3: 200').toBe(200)
    expect.soft(receipt(response)?.status, 'step 3: Payment-Receipt').toBe('success')
    expect.soft(sim.counters.broadcasts, 'step 4: broadcast once').toBe(1)
  })
})
