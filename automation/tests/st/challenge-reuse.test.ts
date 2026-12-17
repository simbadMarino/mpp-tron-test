// ST: unknown or consumed challenge id gives invalid-challenge (SYS-703, SYS-701). No network, no funds.
// Manual test case: ../../../tests/TC-ST-TRON-method.md (TC-ST-027)
import { afterEach, describe, expect, test } from 'vitest'
import { Challenge } from 'mppx'
import { startServer, type TestServer } from '../../src/server.js'
import { alterCredential, createClientMethod, rawCredential, sourceDid } from '../../src/client.js'
import { chainId, payer, recipient, signedTransaction, simulatedTransport, token, transferData } from '../../src/sim.js'
import { toBase58Address } from '../../src/sdk.js'
import { paymentChallenges, problem, problemType, receipt } from '../../src/wire.js'

const servers: TestServer[] = []
afterEach(async () => { await Promise.all(servers.splice(0).map(s => s.close())) })

async function setup() {
  const sim = simulatedTransport()
  const server = await startServer({ transport: sim.transport, currency: token, recipient, amount: '1000000', credentialTypes: ['transaction'],
    confirmation: { timeoutMs: 50, pollIntervalMs: 1 } })
  servers.push(server)
  const method = createClientMethod({ transport: sim.transport, chainId, currency: token, recipients: [recipient], maxAtomicAmount: '1000000' })
  const challenge = Challenge.fromResponse(await fetch(server.resourceUrl), { methods: [method] })
  const credential = await method.createCredential({ challenge })
  const send = (authorization: string) => fetch(server.resourceUrl, { headers: { authorization } })
  return { sim, server, challenge, credential, send }
}

/** A second valid proof for the same challenge: another signed transfer of the same terms (new reference block, new txID). */
const otherProof = async (challenge: Challenge.Challenge) => rawCredential(challenge,
  { type: 'transaction', signature: await signedTransaction(token, transferData(), 7_777) }, sourceDid(chainId, toBase58Address(payer)))

describe('Unknown or consumed challenge id is rejected as invalid-challenge (ST)', () => {
  const variants: Array<[string, string, (t: Awaited<ReturnType<typeof setup>>) => Promise<string>]> = [
    ['A', 'a challenge id the server never issued', async t => alterCredential(t.credential, c => { c.challenge = { ...c.challenge, id: 'A'.repeat(43) } })],
    ['B', 'a consumed challenge with a different valid proof', async t => otherProof(t.challenge)],
    ['C', 'the accepted credential sent again unchanged', async t => t.credential],
  ]
  for (const [variant, label, build] of variants) {
    // Automates: TC-ST-027
    test(`TC-ST-027 variant ${variant} ${label}: 402 invalid-challenge, nothing settled`, async () => {
      const t = await setup()
      const consumed = variant !== 'A'
      if (consumed) {
        const paid = await t.send(t.credential)
        expect(paid.status, 'step 2: the first payment is accepted (200)').toBe(200)
      }
      const before = { broadcasts: t.sim.counters.broadcasts, handler: t.server.handlerCalls() }
      const response = await t.send(await build(t))
      const p = await problem(response)
      expect.soft(response.status, 'step 4: 402').toBe(402)
      expect.soft(p.type, `step 4: problem type invalid-challenge (detail: ${p.detail})`).toBe(problemType('invalid-challenge'))
      expect.soft(paymentChallenges(response).length, 'step 4: fresh Payment challenge').toBe(1)
      expect.soft(receipt(response), 'step 4: no Payment-Receipt').toBeUndefined()
      expect.soft(t.sim.counters.broadcasts - before.broadcasts, 'step 4: nothing broadcast in step 3').toBe(0)
      expect.soft(t.server.handlerCalls() - before.handler, 'step 4: the handler did not run again').toBe(0)
    })
  }

  // Automates: TC-ST-027
  test('TC-ST-027 variant D a fresh challenge with a valid credential is accepted (control)', async () => {
    const t = await setup()
    const response = await t.send(t.credential)
    expect.soft(response.status, 'step 4: 200').toBe(200)
    expect.soft(receipt(response)?.status, 'step 4: Payment-Receipt').toBe('success')
    expect.soft(t.sim.counters.broadcasts, 'step 4: broadcast count 1').toBe(1)
  })
})
