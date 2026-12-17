// ST: an expired challenge is rejected as payment-expired, even when the payment itself is still valid (SYS-704, SYS-701).
// No network, no funds. Manual test case: ../../../tests/TC-ST-TRON-method.md (TC-ST-028)
import { afterEach, describe, expect, test, vi } from 'vitest'
import { Challenge } from 'mppx'
import { startServer, type ServerOptions, type TestServer } from '../../src/server.js'
import { rawCredential, sourceDid } from '../../src/client.js'
import { chainId, payer, payerKey, permit2Simulation, recipient, signedTransaction, simulatedTransport, token, transferData } from '../../src/sim.js'
import { permit2Payload } from '../../src/permit2-sign.js'
import { PERMIT2 } from '../../src/networks.js'
import { toBase58Address } from '../../src/sdk.js'
import { paymentChallenges, problem, problemType, receipt } from '../../src/wire.js'

const servers: TestServer[] = []
afterEach(async () => { vi.useRealTimers(); await Promise.all(servers.splice(0).map(s => s.close())) })

const AMOUNT = '1000000'
const SOURCE = sourceDid(chainId, toBase58Address(payer))
type Kind = 'transaction' | 'permit2' | 'hash'

/** Server for one credential type, and the simulated node counters. */
async function setup(kind: Kind) {
  if (kind === 'permit2') {
    const sim = permit2Simulation()
    const server = await startServer({ transport: sim.server, currency: token, recipient, amount: AMOUNT, credentialTypes: ['permit2'],
      permit2: { spender: sim.spender }, confirmation: { timeoutMs: 50, pollIntervalMs: 1 },
      route: { methodDetails: { chainId, credentialTypes: ['permit2'], permit2Address: PERMIT2.nile, spender: sim.spender } } })
    servers.push(server)
    return { sim, server }
  }
  const sim = simulatedTransport()
  const options: ServerOptions = { transport: sim.transport, currency: token, recipient, amount: AMOUNT, credentialTypes: [kind],
    confirmation: { timeoutMs: 50, pollIntervalMs: 1 }, ...(kind === 'hash' ? { hashPayer: toBase58Address(payer) } : {}) }
  const server = await startServer(options)
  servers.push(server)
  return { sim, server }
}

/** A challenge the server really issues (the SDK keeps a registry of issued challenges). */
async function issuedChallenge(server: TestServer): Promise<Challenge.Challenge<any, any, any>> {
  return Challenge.fromResponse(await fetch(server.resourceUrl))
}

/**
 * Let the challenge expire: only Date is faked, and the clock is moved one second past its expires. Everything built
 * afterwards (transaction expiration, permit deadline, block time) is relative to that new now, so the payment is valid.
 */
function passExpiry(challenge: Challenge.Challenge<any, any, any>) {
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true })
  vi.setSystemTime(Date.parse(challenge.expires!) + 1_000)
}

/** A credential whose payment is still valid well after the challenge expiry. */
async function credential(kind: Kind, challenge: Challenge.Challenge<any, any, any>, sim: ReturnType<typeof simulatedTransport>) {
  if (kind === 'transaction') // expiration 60 s after signing (no cap at the challenge expiry)
    return rawCredential(challenge, { type: 'transaction', signature: await signedTransaction(token, transferData(), 4_242) }, SOURCE)
  if (kind === 'permit2') // deadline 5 minutes after signing: the payload is built as if the challenge had no expiry
    return rawCredential(challenge, await permit2Payload({ ...challenge, expires: undefined } as any, payerKey), SOURCE)
  // hash: the client broadcast the transfer itself and the simulated node reports it successful
  const hash = (await sim.transport.broadcast(await signedTransaction(token, transferData(), 4_343))).replace(/^0x/, '')
  return rawCredential(challenge, { type: 'hash', hash }, SOURCE)
}

describe('Expired challenge is rejected as payment-expired, even with a valid payment (ST)', () => {
  for (const [variant, kind] of [['A', 'transaction'], ['B', 'permit2'], ['C', 'hash']] as const) {
    // Automates: TC-ST-028
    test(`TC-ST-028 variant ${variant} expired challenge with a still-valid ${kind} credential: 402 payment-expired, nothing submitted`, async () => {
      const { sim, server } = await setup(kind)
      const expired = await issuedChallenge(server)
      passExpiry(expired)
      const authorization = await credential(kind, expired, sim)
      const broadcastsBefore = sim.counters.broadcasts
      const response = await fetch(server.resourceUrl, { headers: { authorization } })
      const p = await problem(response)
      expect.soft(response.status, 'step 5: 402').toBe(402)
      expect.soft(p.type, `step 5: problem type payment-expired (detail: ${p.detail})`).toBe(problemType('payment-expired'))
      expect.soft(paymentChallenges(response).length, 'step 5: fresh Payment challenge').toBe(1)
      expect.soft(receipt(response), 'step 5: no Payment-Receipt').toBeUndefined()
      expect.soft(sim.counters.broadcasts - broadcastsBefore, 'step 5: nothing broadcast or submitted by the server').toBe(0)
      expect.soft(server.handlerCalls(), 'step 5: the handler did not run').toBe(0)
    })
  }

  // Automates: TC-ST-028
  test('TC-ST-028 variant D the same transaction credential before the challenge expires is accepted (control)', async () => {
    const { sim, server } = await setup('transaction')
    const live = await issuedChallenge(server)
    const response = await fetch(server.resourceUrl, { headers: { authorization: await credential('transaction', live, sim) } })
    expect.soft(response.status, `step 5: 200 (${JSON.stringify(await response.clone().json().catch(() => null))})`).toBe(200)
    expect.soft(receipt(response)?.status, 'step 5: Payment-Receipt').toBe('success')
    expect.soft(sim.counters.broadcasts, 'step 5: broadcast count 1').toBe(1)
  })
})
