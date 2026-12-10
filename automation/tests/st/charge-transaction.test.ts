// ST: SDK client and server end to end against the simulated node. No network, no funds.
// Manual test cases: ../../../tests/TC-ST-TRON-method.md
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { startServer, type TestServer } from '../../src/server.js'
import { createClientMethod, fetchChallenge, getChallenge, sendCredential } from '../../src/client.js'
import { chainId, recipient, simulatedTransport, token } from '../../src/sim.js'
import { receipt } from '../../src/wire.js'

let server: TestServer
let sim: ReturnType<typeof simulatedTransport>
let method: ReturnType<typeof createClientMethod>

beforeEach(async () => {
  sim = simulatedTransport()
  server = await startServer({ transport: sim.transport, currency: token, recipient, amount: '1000000',
    confirmation: { timeoutMs: 50, pollIntervalMs: 1 } })
  method = createClientMethod({ transport: sim.transport, chainId, currency: token, recipients: [recipient], maxAtomicAmount: '1000000' })
})
afterEach(() => server.close())

/** Steps 1-3 of TC-ST-002: pay once, return the challenge id and the decoded receipt. */
async function payOnce() {
  const challenge = await fetchChallenge(server.resourceUrl, method)
  const response = await sendCredential(server.resourceUrl, await method.createCredential({ challenge }))
  expect(response.status).toBe(200)
  return { challengeId: challenge.id, r: receipt(response) }
}

describe('Transaction credential (ST)', () => {
  // Automates: TC-ST-001
  test('TC-ST-001 client signs without broadcasting; server broadcasts once and settles', async () => {
    const { response: first, challenge } = await getChallenge(server.resourceUrl, method)
    expect(first.status, 'step 1: 402 challenge').toBe(402)
    const authorization = await method.createCredential({ challenge: challenge! })
    expect(sim.counters.broadcasts).toBe(0)
    const response = await sendCredential(server.resourceUrl, authorization)
    expect(response.status).toBe(200)
    expect(sim.counters.broadcasts).toBe(1)
    expect(server.handlerCalls()).toBe(1)
    const r = receipt(response)
    expect(r?.status).toBe('success')
    expect(r?.method).toBe('tron')
    expect(r?.chainId).toBe(chainId)
  })

  // Automates: TC-ST-002
  test('TC-ST-002 receipt content on a successful transaction charge', async () => {
    const { challengeId, r } = await payOnce()
    expect.soft(r?.method, 'method').toBe('tron')
    expect.soft(r?.status, 'status').toBe('success')
    expect.soft(r?.chainId, 'chainId (number)').toBe(chainId)
    expect.soft(r?.challengeId, 'challengeId').toBe(challengeId)
    expect.soft(r?.timestamp, 'timestamp (RFC 3339)').toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/)
    expect.soft(r?.reference, 'reference: 64 lowercase hex characters, no 0x prefix').toMatch(/^[0-9a-f]{64}$/)
  })
})
