// ST: SDK client and server end to end against the simulated node. No network, no funds.
// Manual test cases: ../../../tests/TC-ST-TRON-method.md
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { startServer, type TestServer } from '../../src/server.js'
import { createClientMethod, fetchChallenge, getChallenge, sendCredential } from '../../src/client.js'
import { chainId, recipient, simulatedTransport, simulatedTronWebTransport, token, type SimFlags, type TransferReturn } from '../../src/sim.js'
import { expectRejected } from '../../src/sit.js'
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
  test('TC-ST-001 variant A client signs without broadcasting; server broadcasts once and settles', async () => {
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

  // Automates: TC-ST-003
  const notSuccessful: Array<[string, string, Partial<SimFlags>]> = [
    ['A', 'result REVERT', { failed: true }],
    ['B', 'SUCCESS without Transfer event', { missingLog: true }],
    ['C', 'Transfer event from another contract', { wrongToken: true }],
    ['D', 'Transfer event to another address', { wrongRecipient: true }],
    ['E', 'Transfer event with another value', { wrongAmount: true }],
  ]
  for (const [variant, label, flags] of notSuccessful) {
    test(`TC-ST-003 variant ${variant} settlement rejects a transaction that is not a successful transfer: ${label}`, async () => {
      Object.assign(sim.flags, flags)
      const { challenge } = await getChallenge(server.resourceUrl, method)
      const response = await sendCredential(server.resourceUrl, await method.createCredential({ challenge: challenge! }))
      await expectRejected(response, 'verification-failed', challenge!.id)
      expect.soft(sim.counters.broadcasts, 'step 3: broadcast count').toBe(1)
      expect.soft(server.handlerCalls(), 'step 3: handler did not run').toBe(0)
    })
  }
})

describe('Transfer simulation return value (ST)', () => {
  const servers: TestServer[] = []
  afterEach(async () => { await Promise.all(servers.splice(0).map(s => s.close())) })

  async function setup(transferReturn: TransferReturn) {
    const node = simulatedTronWebTransport(transferReturn)
    const server = await startServer({ transport: node.transport, currency: token, recipient, amount: '1000000',
      confirmation: { timeoutMs: 50, pollIntervalMs: 1 } })
    servers.push(server)
    const method = createClientMethod({ transport: node.transport, chainId, currency: token, recipients: [recipient], maxAtomicAmount: '1000000' })
    return { node, server, method }
  }

  // Automates: TC-ST-004
  const accepted: Array<[string, TransferReturn, string]> = [
    ['A', 'true', 'returns true'],
    ['B', 'empty', 'returns nothing'],
    ['C', 'false', 'returns false'],
  ]
  for (const [variant, transferReturn, label] of accepted) {
    test(`TC-ST-004 variant ${variant} transfer simulation does not evaluate the return value: ${label}`, async () => {
      const { node, server, method } = await setup(transferReturn)
      const { response: first, challenge } = await getChallenge(server.resourceUrl, method)
      expect(first.status, 'step 1: 402 challenge').toBe(402)
      const authorization = await method.createCredential({ challenge: challenge! })
      const response = await sendCredential(server.resourceUrl, authorization)
      expect.soft(response.status, 'step 3: status').toBe(200)
      expect.soft(receipt(response)?.status, 'step 3: receipt status').toBe('success')
      expect.soft(node.counters.broadcasts, 'step 4: broadcast count').toBe(1)
      expect.soft(server.handlerCalls(), 'step 4: handler ran once').toBe(1)
    })
  }

  test('TC-ST-004 variant D transfer simulation does not evaluate the return value: the call reverts', async () => {
    const { node, server, method } = await setup('revert')
    const { response: first, challenge } = await getChallenge(server.resourceUrl, method)
    expect(first.status, 'step 1: 402 challenge').toBe(402)
    const authorization = await method.createCredential({ challenge: challenge! }).catch(() => undefined)
    if (authorization) {
      const response = await sendCredential(server.resourceUrl, authorization)
      await expectRejected(response, 'verification-failed', challenge!.id)
    }
    expect.soft(node.counters.broadcasts, 'step 4: nothing broadcast').toBe(0)
    expect.soft(server.handlerCalls(), 'step 4: handler did not run').toBe(0)
  })
})


describe('Confirmation before receipt (ST)', () => {
  const servers: TestServer[] = []
  afterEach(async () => { await Promise.all(servers.splice(0).map(s => s.close())) })
  const DELAY = 5_000

  async function pay(flags: Partial<SimFlags>, solidified: boolean) {
    const sim = simulatedTransport()
    Object.assign(sim.flags, flags)
    const server = await startServer({ transport: sim.transport, currency: token, recipient, amount: '1000000',
      confirmation: { timeoutMs: 20_000, pollIntervalMs: 100, solidified } })
    servers.push(server)
    const method = createClientMethod({ transport: sim.transport, chainId, currency: token, recipients: [recipient], maxAtomicAmount: '1000000' })
    const { response: first, challenge } = await getChallenge(server.resourceUrl, method)
    expect(first.status, 'step 1: 402 challenge').toBe(402)
    const authorization = await method.createCredential({ challenge: challenge! })
    expect.soft(sim.counters.broadcasts, 'step 3: client does not broadcast').toBe(0)
    const response = await sendCredential(server.resourceUrl, authorization)
    const answeredAt = Date.now()
    expect(response.status, 'step 4: status').toBe(200)
    expect.soft(receipt(response)?.status, 'step 4: receipt status').toBe('success')
    expect.soft(sim.counters.broadcasts, 'step 5: broadcast once').toBe(1)
    expect.soft(server.handlerCalls(), 'step 5: handler ran once').toBe(1)
    return { sim, answeredAt }
  }

  // Automates: TC-ST-001
  test('TC-ST-001 variant B default policy waits for a delayed inclusion and does not wait for solidification', async () => {
    const { sim, answeredAt } = await pay({ includeAfterMs: DELAY, solidifyAfterMs: Infinity }, false)
    const { broadcast, included } = sim.timeline
    expect.soft(included, 'step 6: the full-node endpoint reported the transaction').toBeDefined()
    expect.soft(answeredAt >= (included ?? Infinity), 'step 6: 200 not before the transaction was reported in a block').toBe(true)
    expect.soft(answeredAt - broadcast! >= DELAY, `step 6: server waited the ${DELAY} ms inclusion delay (no fixed latency)`).toBe(true)
    expect.soft(sim.timeline.solidified, 'step 6: receipt did not need a solidified block (default policy)').toBeUndefined()
  })

  // Automates: TC-ST-001
  test('TC-ST-001 variant C solidified policy returns the receipt only after the block is solidified', async () => {
    const { sim, answeredAt } = await pay({ includeAfterMs: 0, solidifyAfterMs: DELAY }, true)
    const { broadcast, solidified } = sim.timeline
    expect.soft(solidified, 'step 6: the solidity endpoint reported the transaction').toBeDefined()
    expect.soft(answeredAt >= (solidified ?? Infinity), 'step 6: 200 not before the solidity endpoint reported the transaction').toBe(true)
    expect.soft(answeredAt - broadcast! >= DELAY, `step 6: server waited the ${DELAY} ms solidification delay`).toBe(true)
  })
})
