// ST: charge request fields and chainId (SYS-201, SYS-106, SYS-205). No network, no funds.
// Manual test cases: ../../../tests/TC-ST-TRON-method.md (TC-ST-013, TC-ST-014)
import { afterEach, describe, expect, test } from 'vitest'
import { startServer, TEST_SECRET, type TestServer } from '../../src/server.js'
import { createClientMethod, serverSignedChallenge } from '../../src/client.js'
import { chainId, recipient, simulatedTransport, token } from '../../src/sim.js'
import { onlyChallenge } from '../../src/wire.js'

const servers: TestServer[] = []
afterEach(async () => { await Promise.all(servers.splice(0).map(s => s.close())) })

async function setup() {
  const sim = simulatedTransport()
  const server = await startServer({ transport: sim.transport, currency: token, recipient, amount: '1000000',
    route: { description: 'tc-st-013', externalId: 'order-tc-st-013' } })
  servers.push(server)
  const method = createClientMethod({ transport: sim.transport, chainId, currency: token, recipients: [recipient], maxAtomicAmount: '1000000' })
  const issued = onlyChallenge(await fetch(server.resourceUrl))
  return { sim, method, issued }
}

/** Ask the SDK client for a credential; report whether it refused and what it signed or broadcast meanwhile. */
async function attempt(ctx: Awaited<ReturnType<typeof setup>>, request: Record<string, unknown>) {
  const before = { ...ctx.sim.counters }
  let error: unknown
  try { await ctx.method.createCredential({ challenge: serverSignedChallenge(ctx.issued, request, TEST_SECRET) }) } catch (e) { error = e }
  return { refused: error !== undefined, error, signatures: ctx.sim.counters.signatures - before.signatures, broadcasts: ctx.sim.counters.broadcasts - before.broadcasts }
}

const without = (request: Record<string, any>, field: string) => Object.fromEntries(Object.entries(request).filter(([k]) => k !== field))

describe('Charge request shared fields (ST)', () => {
  // Automates: TC-ST-013
  test('TC-ST-013 variant A server issues amount, currency and recipient in the required format, with no expiry in the request', async () => {
    const { issued } = await setup()
    const { request, params } = issued
    expect.soft(request.amount, 'amount is a digits-only base-unit string').toMatch(/^(0|[1-9][0-9]*)$/)
    expect.soft(request.currency, 'currency present').toBeTypeOf('string')
    expect.soft(request.recipient, 'recipient present').toBeTypeOf('string')
    expect.soft(request.externalId, 'externalId is a string').toBe('order-tc-st-013')
    if ('description' in request) expect.soft(request.description, 'description, when in the request, is a string').toBeTypeOf('string')
    expect.soft(request, 'no expires inside the request (SYS-106)').not.toHaveProperty('expires')
    expect.soft(params.expires, 'expires auth-param present').toBeTruthy()
  })

  const invalid: Array<[string, string, (r: Record<string, any>, p: Record<string, string>) => Record<string, any>]> = [
    ['B', 'amount "1.5"', r => ({ ...r, amount: '1.5' })],
    ['C', 'amount "-1"', r => ({ ...r, amount: '-1' })],
    ['D', 'amount "1e6"', r => ({ ...r, amount: '1e6' })],
    ['E', 'amount "+1000000"', r => ({ ...r, amount: '+1000000' })],
    ['F', 'currency missing', r => without(r, 'currency')],
    ['G', 'recipient missing', r => without(r, 'recipient')],
    ['H', 'expires inside the request', (r, p) => ({ ...r, expires: p.expires })],
  ]
  for (const [variant, label, change] of invalid) {
    // Automates: TC-ST-013
    test(`TC-ST-013 variant ${variant} client refuses a challenge with ${label}, without signing`, async () => {
      const ctx = await setup()
      const result = await attempt(ctx, change(ctx.issued.request, ctx.issued.params))
      expect.soft(result.refused, 'step 2: client refuses the challenge').toBe(true)
      expect.soft(result.signatures, 'step 3: nothing signed').toBe(0)
      expect.soft(result.broadcasts, 'step 3: nothing broadcast').toBe(0)
    })
  }

  // Automates: TC-ST-013
  test('TC-ST-013 variant I client accepts the valid request built the same way (control)', async () => {
    const ctx = await setup()
    const result = await attempt(ctx, ctx.issued.request)
    expect(result.error, 'step 2: client creates a credential').toBeUndefined()
  })
})

describe('Client chainId check (ST)', () => {
  const chains: Array<[string, string, number]> = [
    ['A', 'mainnet (not configured)', 728126428],
    ['B', 'Shasta (not configured)', 2494104990],
    ['C', 'not a TRON network', 3448148189],
  ]
  for (const [variant, label, otherChain] of chains) {
    // Automates: TC-ST-014
    test(`TC-ST-014 variant ${variant} client configured for Nile refuses chainId ${otherChain}, ${label}`, async () => {
      const ctx = await setup()
      const { request } = ctx.issued
      const result = await attempt(ctx, { ...request, methodDetails: { ...request.methodDetails, chainId: otherChain } })
      expect.soft(result.refused, 'step 1: client refuses the challenge').toBe(true)
      expect.soft(result.signatures, 'step 2: nothing signed').toBe(0)
      expect.soft(result.broadcasts, 'step 2: nothing broadcast').toBe(0)
    })
  }

  // Automates: TC-ST-014
  test('TC-ST-014 variant D client configured for Nile accepts a Nile challenge (control)', async () => {
    const ctx = await setup()
    const result = await attempt(ctx, ctx.issued.request)
    expect(result.error, 'step 1: client creates a credential').toBeUndefined()
  })
})
