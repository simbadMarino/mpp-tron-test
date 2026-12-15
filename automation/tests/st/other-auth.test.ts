// ST: other authentication and access policy around a payment (SYS-102, 103, 122, 127). No network, no funds.
// Manual test cases: ../../../tests/TC-ST-TRON-method.md (TC-ST-010, TC-ST-011)
import { afterEach, describe, expect, test } from 'vitest'
import { Challenge } from 'mppx'
import { startServer, type ServerOptions, type TestServer } from '../../src/server.js'
import { createClientMethod, getChallenge } from '../../src/client.js'
import { chainId, recipient, simulatedTransport, token } from '../../src/sim.js'
import { paymentChallenges, receipt } from '../../src/wire.js'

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

/**
 * Other authentication as an mppx attestation verifier on an API key header. An API key header (not
 * Authorization) keeps the Payment credential in its default field: the SDK reads credentials only from
 * Authorization (issue 07), which would otherwise hide these checks.
 * Outcomes: no key -> absent, VALID -> verified, DENIED (authenticated, denied by policy) -> unverified,
 * anything else -> invalid. mppx answers invalid with 401 and absent/unverified with 403.
 */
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
const authenticated = (extra: Partial<ServerOptions> = {}) => setup({ mppx: { attestation: { apiKey } }, ...extra })

describe('Other authentication before payment (ST)', () => {
  // Automates: TC-ST-010
  test('TC-ST-010 variant A other authentication fails without a Payment credential: 401/403, not 402', async () => {
    const { server } = await authenticated()
    const cases: Array<[string, Record<string, string>, number]> = [
      ['step 1: no key', {}, 401],
      ['step 2: malformed key', { [API_KEY]: 'garbage' }, 401],
      ['step 3: authenticated, denied by policy', { [API_KEY]: 'DENIED' }, 403],
    ]
    for (const [label, headers, status] of cases) {
      const response = await fetch(server.resourceUrl, { headers })
      expect.soft(response.status, `${label}: status (not 402)`).toBe(status)
      expect.soft(paymentChallenges(response).length, `${label}: no Payment challenge (SHOULD)`).toBe(0)
    }
  })

  // Automates: TC-ST-010
  test('TC-ST-010 variant B other authentication fails with a Payment credential: nothing consumed; retry succeeds', async () => {
    const { sim, server, method } = await authenticated()
    const first = await fetch(server.resourceUrl, { headers: { [API_KEY]: 'VALID' } })
    expect(first.status, 'step 1: 402 challenge').toBe(402)
    const challenge = Challenge.fromResponse(first, { methods: [method] })
    const credential = await method.createCredential({ challenge })
    const denied = await fetch(server.resourceUrl, { headers: { authorization: credential, [API_KEY]: 'garbage' } })
    expect.soft(denied.status, 'step 3: 401').toBe(401)
    expect.soft(receipt(denied), 'step 3: no Payment-Receipt').toBeUndefined()
    expect.soft(sim.counters.broadcasts, 'step 4: nothing broadcast (proof not consumed)').toBe(0)
    expect.soft(server.handlerCalls(), 'step 4: handler did not run').toBe(0)
    const retry = await fetch(server.resourceUrl, { headers: { authorization: credential, [API_KEY]: 'VALID' } })
    expect.soft(retry.status, 'step 5: same credential with valid authentication: 200 (first presentation)').toBe(200)
    expect.soft(receipt(retry)?.status, 'step 5: receipt status').toBe('success')
    expect.soft(receipt(retry)?.challengeId, 'step 5: receipt for the original challenge').toBe(challenge.id)
    expect.soft(sim.counters.broadcasts, 'step 6: broadcast once').toBe(1)
    expect.soft(server.handlerCalls(), 'step 6: handler ran once').toBe(1)
  })
})

describe('Policy denial after settlement (ST)', () => {
  // Automates: TC-ST-011
  test('TC-ST-011 policy denial after settlement returns 403 without a challenge or receipt', async () => {
    const { sim, server, method } = await setup({ denyAfterPayment: { status: 403, body: {
      type: 'about:blank', title: 'Forbidden', status: 403, detail: 'Payment settled; access denied by policy.' } } })
    const { challenge } = await getChallenge(server.resourceUrl, method)
    const response = await fetch(server.resourceUrl, { headers: { authorization: await method.createCredential({ challenge: challenge! }) } })
    expect.soft(response.status, 'step 2: 403').toBe(403)
    expect.soft(paymentChallenges(response).length, 'step 2: no Payment challenge').toBe(0)
    expect.soft(response.headers.get('payment-receipt'), 'step 2: no Payment-Receipt header').toBeNull()
    expect.soft(sim.counters.broadcasts, 'step 3: payment settled (broadcast once)').toBe(1)
    expect.soft(server.handlerCalls(), 'step 3: handler ran once').toBe(1)
  })
})
