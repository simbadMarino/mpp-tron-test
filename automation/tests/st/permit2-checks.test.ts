// ST: a permit2 credential is checked before submission (SYS-404, SYS-320, SYS-321, SYS-213, SYS-701). No network, no funds.
// Manual test case: ../../../tests/TC-ST-TRON-method.md (TC-ST-024)
import { afterEach, describe, expect, test } from 'vitest'
import { Challenge } from 'mppx'
import { signPermit as sharedSignPermit } from '../../src/permit2-sign.js'
import { encodePacked, keccak256, type Hex } from 'viem'
import { startServer, TEST_SECRET, type ServerOptions, type TestServer } from '../../src/server.js'
import { alterCredential, createClientMethod, decodeCredential, rawCredential, serverSignedChallenge } from '../../src/client.js'
import { chainId, payerKey, permit2Simulation, recipient, testAddress, token } from '../../src/sim.js'
import { onlyChallenge, paymentChallenges, problem, problemType, receipt } from '../../src/wire.js'
import { PERMIT2 } from '../../src/networks.js'
import { toBase58Address } from '../../src/sdk.js'
import { expectStartupRefused } from '../../src/sit.js'

const servers: TestServer[] = []
afterEach(async () => { await Promise.all(servers.splice(0).map(s => s.close())) })

const AMOUNT = '1000000'
const B = toBase58Address(testAddress('6'))
const Q = toBase58Address(testAddress('7'))
const Q_KEY = '7'.repeat(64)
const OTHER_TOKEN = toBase58Address(testAddress('8'))
const SPLIT = '400000'

type Route = { externalId?: string; splits?: boolean }
type Payload = { permit: { permitted: Array<{ token: string; amount: string }>; nonce: string; deadline: string }
  transferDetails: Array<{ to: string; requestedAmount: string }>; witness: { challengeHash: Hex; externalId: string }; signature: Hex }

/** Server with the Permit2 spender as its relayer, and an SDK client that pays with permit2. */
async function setup(route: Route = {}) {
  const sim = permit2Simulation()
  const methodDetails = { chainId, credentialTypes: ['permit2'], permit2Address: PERMIT2.nile, spender: sim.spender,
    ...(route.splits ? { splits: [{ recipient: B, amount: SPLIT }] } : {}) }
  const server = await startServer({ transport: sim.server, currency: token, recipient, amount: AMOUNT, credentialTypes: ['permit2'],
    permit2: { spender: sim.spender }, confirmation: { timeoutMs: 50, pollIntervalMs: 1 },
    route: { methodDetails, ...(route.externalId ? { externalId: route.externalId } : {}) } })
  servers.push(server)
  const client = createClientMethod({ transport: sim.client, chainId, currency: token, recipients: [recipient, B], maxAtomicAmount: AMOUNT,
    credentialTypes: ['permit2'], permit2: { spender: sim.spender } })
  const valid = await client.createCredential({ challenge: Challenge.fromResponse(await fetch(server.resourceUrl), { methods: [client] }) })
  return { sim, server, valid }
}

/** Re-sign with the shared harness signer (src/permit2-sign.ts), as the SDK client's permitTypedData does. */
const signPermit = (payload: Payload, md: { chainId: number; permit2Address: string; spender: string }, key = payerKey) => sharedSignPermit(payload, md, key)

/** The valid credential with its payload changed and signed again (by `key`, for `spender` when given); source dropped when asked. */
async function changed(valid: string, change: (p: Payload) => void, options: { key?: string; spender?: string; dropSource?: boolean } = {}) {
  const { challenge, payload } = decodeCredential(valid)
  const p = structuredClone(payload) as Payload
  change(p)
  const md = challenge.request ? JSON.parse(Buffer.from(challenge.request, 'base64url').toString('utf8')).methodDetails : undefined
  p.signature = await signPermit(p, { ...md, ...(options.spender ? { spender: options.spender } : {}) }, options.key)
  return alterCredential(valid, c => { c.payload = p as any; if (options.dropSource) delete (c as any).source })
}

/** [variant, label, expected problem type, route, credential builder] */
const variants: Array<[string, string, string, Route, (valid: string, server: TestServer, spender: string) => Promise<string>]> = [
  ['A', 'source omitted', 'verification-failed', {}, v => changed(v, () => {}, { dropSource: true })],
  ['B', 'permit signed by another key Q, source P', 'verification-failed', {}, v => changed(v, () => {}, { key: Q_KEY })],
  ['C', 'signed spender is Q (not methodDetails.spender, not the relayer)', 'verification-failed', {}, v => changed(v, () => {}, { spender: Q })],
  ['D', 'challenge whose methodDetails.spender is Q, permit signed for Q', 'invalid-challenge', {}, async (v, server) => {
    // Built by hand and signed with the server secret; the permit is signed for that challenge and spender Q.
    const issued = onlyChallenge(await fetch(server.resourceUrl))
    const request = { ...issued.request, methodDetails: { ...issued.request.methodDetails, spender: Q } }
    const challenge = serverSignedChallenge(issued, request, TEST_SECRET)
    const { payload, source } = decodeCredential(v)
    const p = structuredClone(payload) as Payload
    p.witness.challengeHash = keccak256(encodePacked(['string', 'string'], [challenge.id, challenge.realm]))
    p.signature = await signPermit(p, { ...request.methodDetails, spender: Q })
    return rawCredential(challenge, p as any, source)
  }],
  ['E', 'deadline one minute in the past', 'payment-expired', {}, v => changed(v, p => { p.permit.deadline = String(Math.floor(Date.now() / 1000) - 60) })],
  ['F', 'witness.challengeHash of another challenge', 'verification-failed', {}, v => changed(v, p => { p.witness.challengeHash = `0x${'cd'.repeat(32)}` })],
  ['G', 'request externalId "order-1", witness.externalId "order-2"', 'verification-failed', { externalId: 'order-1' },
    v => changed(v, p => { p.witness.externalId = 'order-2' })],
  ['H', 'request without externalId, witness.externalId "x" (must be "")', 'verification-failed', {}, v => changed(v, p => { p.witness.externalId = 'x' })],
  ['I', 'no splits, but two transferDetails entries', 'verification-failed', {},
    v => changed(v, p => { p.transferDetails.push({ to: B, requestedAmount: '1' }) })],
  ['J', 'permitted token is another TRC-20 token', 'verification-failed', {}, v => changed(v, p => { p.permit.permitted[0]!.token = OTHER_TOKEN })],
  ['K', 'splits challenge, transferDetails in the wrong order (split first)', 'verification-failed', { splits: true },
    v => changed(v, p => { p.transferDetails.reverse() })],
  ['L', 'primary requestedAmount one base unit below the requirement', 'payment-insufficient', {},
    v => changed(v, p => { p.transferDetails[0]!.requestedAmount = String(BigInt(p.transferDetails[0]!.requestedAmount) - 1n) })],
  ['M', 'primary transferDetails.to is not the recipient', 'verification-failed', {}, v => changed(v, p => { p.transferDetails[0]!.to = Q })],
]

describe('Permit2 credential is checked before submission (ST)', () => {
  for (const [variant, label, type, route, build] of variants) {
    // Automates: TC-ST-024
    test(`TC-ST-024 variant ${variant} ${label}: 402 ${type}, nothing submitted`, async () => {
      const { sim, server, valid } = await setup(route)
      const authorization = await build(valid, server, sim.spender)
      const response = await fetch(server.resourceUrl, { headers: { authorization } })
      const p = await problem(response)
      expect.soft(response.status, 'step 4: 402').toBe(402)
      expect.soft(p.type, `step 4: problem type ${type} (detail: ${p.detail})`).toBe(problemType(type))
      expect.soft(paymentChallenges(response).length, 'step 4: fresh Payment challenge').toBe(1)
      expect.soft(receipt(response), 'step 4: no Payment-Receipt').toBeUndefined()
      expect.soft(sim.counters.broadcasts, 'step 4: nothing submitted').toBe(0)
    })
  }

  // Automates: TC-ST-024
  test('TC-ST-024 variant Q permit nonce already used: 402 verification-failed, nothing submitted', async () => {
    const { sim, server, valid } = await setup()
    // The client signed with an unused nonce; by the time the server checks, Permit2 reports it used (SYS-713).
    sim.flags.noncesUsed = true
    const response = await fetch(server.resourceUrl, { headers: { authorization: valid } })
    const p = await problem(response)
    expect.soft(response.status, 'step 4: 402').toBe(402)
    expect.soft(p.type, `step 4: problem type verification-failed (detail: ${p.detail})`).toBe(problemType('verification-failed'))
    expect.soft(paymentChallenges(response).length, 'step 4: fresh Payment challenge').toBe(1)
    expect.soft(receipt(response), 'step 4: no Payment-Receipt').toBeUndefined()
    expect.soft(sim.counters.broadcasts, 'step 4: nothing submitted').toBe(0)
  })

  // Automates: TC-ST-024
  test('TC-ST-024 variant N server configured with a Permit2 spender that is not its relayer is refused', async () => {
    const sim = permit2Simulation()
    const options: ServerOptions = { transport: sim.server, currency: token, recipient, amount: AMOUNT, credentialTypes: ['permit2'], permit2: { spender: Q },
      route: { methodDetails: { chainId, credentialTypes: ['permit2'], permit2Address: PERMIT2.nile, spender: Q } } }
    await expectStartupRefused(options, 'step 1')
    expect.soft(sim.counters.broadcasts, 'step 4: nothing broadcast').toBe(0)
  })

  for (const [variant, label, route] of [['O', 'no splits, no externalId', {}], ['P', 'splits challenge', { splits: true }]] as const) {
    // Automates: TC-ST-024
    test(`TC-ST-024 variant ${variant} valid permit2 credential, ${label}, is accepted (control)`, async () => {
      const { sim, server, valid } = await setup(route)
      const response = await fetch(server.resourceUrl, { headers: { authorization: valid } })
      expect.soft(response.status, 'step 4: 200').toBe(200)
      expect.soft(receipt(response)?.status, 'step 4: Payment-Receipt').toBe('success')
      expect.soft(sim.counters.broadcasts, 'step 4: submitted once').toBe(1)
    })
  }
})
