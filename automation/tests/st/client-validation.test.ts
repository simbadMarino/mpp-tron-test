// ST: the client validates the challenge before paying (SYS-304, SYS-106). No network, no funds.
// Manual test case: ../../../tests/TC-ST-TRON-method.md (TC-ST-021)
import { afterEach, describe, expect, test } from 'vitest'
import { startServer, TEST_SECRET, type TestServer } from '../../src/server.js'
import { createClientMethod, decodeCredential, serverSignedChallenge } from '../../src/client.js'
import { chainId, permit2Simulation, recipient, simulatedTronWebTransport, testAddress, token } from '../../src/sim.js'
import { onlyChallenge, type WireChallenge } from '../../src/wire.js'
import { PERMIT2 } from '../../src/networks.js'
import { toBase58Address, type TronTransport } from '../../src/sdk.js'

const servers: TestServer[] = []
afterEach(async () => { await Promise.all(servers.splice(0).map(s => s.close())) })

const R = toBase58Address(recipient)
const B = toBase58Address(testAddress('6'))
const Q = toBase58Address(testAddress('7'))
const OTHER_TOKEN = toBase58Address(testAddress('8'))
const AMOUNT = '1000000'
const FIVE_MINUTES = 300_000
type Type = 'transaction' | 'permit2'

/**
 * A client of the given type and a valid issued challenge to build variants from. Transaction clients use the
 * SDK's own TronWeb transaction builder (offline), so expiry handling is the SDK's; successful signings are counted.
 */
async function setup(type: Type) {
  let signatures = 0
  let broadcasts: () => number
  let transport: TronTransport
  let inspect: TronTransport['inspectTransaction']
  let server: TestServer
  let spender: string | undefined
  if (type === 'transaction') {
    const sim = simulatedTronWebTransport('true')
    transport = { ...sim.transport, signTransaction: async (...args: Parameters<TronTransport['signTransaction']>) => {
      const signed = await sim.transport.signTransaction(...args); signatures++; return signed } }
    broadcasts = () => sim.counters.broadcasts
    inspect = sim.transport.inspectTransaction
    server = await startServer({ transport: sim.transport, currency: token, recipient, amount: AMOUNT })
  } else {
    const sim = permit2Simulation()
    spender = sim.spender
    transport = { ...sim.client, signTypedData: (async (data: any) => { const s = await sim.client.signTypedData!(data); signatures++; return s }) as TronTransport['signTypedData'] }
    broadcasts = () => sim.counters.broadcasts
    inspect = sim.transport.inspectTransaction
    server = await startServer({ transport: sim.server, currency: token, recipient, amount: AMOUNT, credentialTypes: ['permit2'], permit2: { spender: sim.spender },
      route: { methodDetails: { chainId, credentialTypes: ['permit2'], permit2Address: PERMIT2.nile, spender: sim.spender, splits: [{ recipient: B, amount: '1' }] } } })
  }
  servers.push(server)
  const method = createClientMethod({ transport, chainId, currency: token, recipients: [R, B], maxAtomicAmount: AMOUNT, credentialTypes: [type],
    ...(spender ? { permit2: { spender } } : {}) })
  const issued = onlyChallenge(await fetch(server.resourceUrl))
  return { method, issued, inspect, counts: () => ({ signatures, broadcasts: broadcasts() }) }
}

/** Ask the client for a credential on a hand-built challenge; report refusal and what was signed or broadcast. */
async function attempt(ctx: Awaited<ReturnType<typeof setup>>, change: (issued: WireChallenge) => { request?: Record<string, any>; expires?: string }) {
  const { request = ctx.issued.request, expires } = change(ctx.issued)
  const before = ctx.counts()
  let credential: string | undefined
  let error: unknown
  try { credential = await ctx.method.createCredential({ challenge: serverSignedChallenge(ctx.issued, request, TEST_SECRET, expires ? { expires } : {}) }) }
  catch (e) { error = e }
  const after = ctx.counts()
  return { credential, refused: error !== undefined, signatures: after.signatures - before.signatures, broadcasts: after.broadcasts - before.broadcasts }
}

const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString()
const withSplits = (request: Record<string, any>, splits: Array<{ recipient: string; amount: string }>) =>
  ({ ...request, methodDetails: { ...request.methodDetails, splits } })

describe('Client validates the challenge before paying (ST)', () => {
  const refused: Array<[string, Type, string, (i: WireChallenge) => { request?: Record<string, any>; expires?: string }]> = [
    ['A', 'transaction', 'amount above maxAtomicAmount', i => ({ request: { ...i.request, amount: '1000001' } })],
    ['B', 'transaction', 'a currency not in currencies', i => ({ request: { ...i.request, currency: OTHER_TOKEN } })],
    ['C', 'transaction', 'a primary recipient not in recipients', i => ({ request: { ...i.request, recipient: Q } })],
    ['D', 'permit2', 'one split recipient not in recipients', i => ({ request: withSplits(i.request, [{ recipient: B, amount: '1' }, { recipient: Q, amount: '1' }]) })],
    ['E', 'transaction', 'chainId 728126428 (not configured)', i => ({ request: { ...i.request, methodDetails: { ...i.request.methodDetails, chainId: 728126428 } } })],
    ['F', 'permit2', 'splits totalling the amount', i => ({ request: withSplits(i.request, [{ recipient: B, amount: AMOUNT }]) })],
    ['G', 'transaction', 'expires one minute in the past', () => ({ expires: inMinutes(-1) })],
    ['H', 'permit2', 'expires one minute in the past', () => ({ expires: inMinutes(-1) })],
    // SYS-713 (SHOULD): permit2Address other than the SYS-014 deployment for the chainId; permit2 is the only type offered.
    ['K', 'permit2', 'a permit2Address that is not the Permit2 deployment', i => ({ request: { ...i.request,
      methodDetails: { ...i.request.methodDetails, credentialTypes: ['permit2'], permit2Address: OTHER_TOKEN } } })],
  ]
  for (const [variant, type, label, change] of refused) {
    // Automates: TC-ST-021
    test(`TC-ST-021 variant ${variant} client (${type}) refuses a challenge with ${label}, without signing`, async () => {
      const result = await attempt(await setup(type), change)
      expect.soft(result.refused, 'step 1: client refuses the challenge').toBe(true)
      expect.soft(result.signatures, 'step 2: nothing signed').toBe(0)
      expect.soft(result.broadcasts, 'step 2: nothing broadcast').toBe(0)
    })
  }

  // Automates: TC-ST-021
  test('TC-ST-021 variant I permit2 deadline ends at the earlier of expires and 5 minutes after signing (control)', async () => {
    const ctx = await setup('permit2')
    const expires = inMinutes(10)
    const result = await attempt(ctx, () => ({ expires }))
    const signedBy = Date.now()
    expect(result.credential, 'step 1: client creates a credential').toBeDefined()
    const deadline = Number(decodeCredential(result.credential!).payload.permit.deadline) * 1000
    expect.soft(deadline, 'step 3: deadline not after expires').toBeLessThanOrEqual(Date.parse(expires))
    expect.soft(deadline, 'step 3: deadline not more than 5 minutes after signing').toBeLessThanOrEqual(signedBy + FIVE_MINUTES)
  })

  // Automates: TC-ST-021
  test('TC-ST-021 variant J transaction expiration ends at the earlier of expires and 5 minutes after signing (control)', async () => {
    const ctx = await setup('transaction')
    // 30 seconds: shorter than the default transaction lifetime, so the cap at the challenge expires is exercised.
    const expires = new Date(Date.now() + 30_000).toISOString()
    const result = await attempt(ctx, () => ({ expires }))
    const signedBy = Date.now()
    expect(result.credential, 'step 1: client creates a credential').toBeDefined()
    const { expiration } = await ctx.inspect(decodeCredential(result.credential!).payload.signature)
    expect.soft(expiration, 'step 3: expiration not after expires').toBeLessThanOrEqual(Date.parse(expires))
    expect.soft(expiration, 'step 3: expiration not more than 5 minutes after signing').toBeLessThanOrEqual(signedBy + FIVE_MINUTES)
  })
})
