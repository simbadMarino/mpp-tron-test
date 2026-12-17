// ST: concurrent submissions settle at most one payment (SYS-712, SYS-710). No network, no funds.
// Manual test case: ../../../tests/TC-ST-TRON-method.md (TC-ST-029)
import { afterEach, describe, expect, test } from 'vitest'
import { Challenge, Store } from 'mppx'
import { startServer, type ServerOptions, type TestServer } from '../../src/server.js'
import { getRawChallenge, rawCredential, sourceDid } from '../../src/client.js'
import { chainId, payer, recipient, signedTransaction, simulatedTransport, token, transferData } from '../../src/sim.js'
import { toBase58Address } from '../../src/sdk.js'
import { problem, problemType, receipt } from '../../src/wire.js'
import { sponsorshipConfig } from '../../src/sit.js'

const servers: TestServer[] = []
afterEach(async () => { await Promise.all(servers.splice(0).map(s => s.close())) })

const SOURCE = sourceDid(chainId, toBase58Address(payer))
const REALM = 'concurrency.test'

/** One simulated node; the node reports a broadcast transaction in a block only 1 s later, so the requests overlap. */
function node() {
  const sim = simulatedTransport()
  sim.flags.includeAfterMs = 1_000
  return sim
}

async function server(sim: ReturnType<typeof simulatedTransport>, extra: Partial<ServerOptions> = {}) {
  const s = await startServer({ transport: sim.transport, currency: token, recipient, amount: '1000000', credentialTypes: ['transaction', 'hash'],
    hashPayer: toBase58Address(payer), confirmation: { timeoutMs: 5_000, pollIntervalMs: 20 }, mppx: { realm: REALM }, ...extra })
  servers.push(s)
  return s
}

const challengeOf = async (s: TestServer) => Challenge.fromResponse(await fetch(s.resourceUrl))
let sequence = 20_000
const transaction = async (challenge: Challenge.Challenge) =>
  rawCredential(challenge, { type: 'transaction', signature: await signedTransaction(token, transferData(), ++sequence) }, SOURCE)

/** Send every [url, credential] pair at the same moment; summarize the outcome. */
async function race(requests: Array<[string, string]>) {
  const responses = await Promise.all(requests.map(([url, authorization]) => fetch(url, { headers: { authorization } })))
  const ok = responses.filter(r => r.status >= 200 && r.status < 300)
  const others = responses.filter(r => !(r.status >= 200 && r.status < 300))
  return { statuses: responses.map(r => r.status), ok, others }
}

function expectOneSettled(result: Awaited<ReturnType<typeof race>>, handlerCalls: number, broadcasts: number, expectedBroadcasts: number) {
  expect.soft(result.ok.length, `step 4: exactly one 2xx (statuses ${result.statuses.join(', ')})`).toBe(1)
  expect.soft(result.ok.map(r => receipt(r)?.status), 'step 4: the 2xx carries a Payment-Receipt').toEqual(['success'])
  expect.soft(result.others.filter(r => receipt(r) !== undefined).length, 'step 4: no other response carries a Payment-Receipt').toBe(0)
  expect.soft(broadcasts, `step 4: server broadcasts ${expectedBroadcasts}`).toBe(expectedBroadcasts)
  expect.soft(handlerCalls, 'step 4: the handler ran exactly once').toBe(1)
}

describe('Concurrent submissions settle at most one payment (ST)', () => {
  // Automates: TC-ST-029
  test('TC-ST-029 variant A the same transaction credential sent 5 times at once', async () => {
    const sim = node(); const s = await server(sim)
    const credential = await transaction(await challengeOf(s))
    const result = await race(Array.from({ length: 5 }, () => [s.resourceUrl, credential] as [string, string]))
    expectOneSettled(result, s.handlerCalls(), sim.counters.broadcasts, 1)
  })

  // Automates: TC-ST-029
  test('TC-ST-029 variant B two different valid transaction credentials for one challenge, at once', async () => {
    const sim = node(); const s = await server(sim)
    const challenge = await challengeOf(s)
    const result = await race([[s.resourceUrl, await transaction(challenge)], [s.resourceUrl, await transaction(challenge)]])
    expectOneSettled(result, s.handlerCalls(), sim.counters.broadcasts, 1)
  })

  // Automates: TC-ST-029
  test('TC-ST-029 variant C one client-broadcast transfer as a hash credential under two challenges, at once', async () => {
    const sim = node(); const s = await server(sim)
    const [c1, c2] = [await challengeOf(s), await challengeOf(s)]
    const hash = (await sim.transport.broadcast(await signedTransaction(token, transferData(), ++sequence))).replace(/^0x/, '')
    const before = sim.counters.broadcasts
    const result = await race([[s.resourceUrl, rawCredential(c1, { type: 'hash', hash }, SOURCE)], [s.resourceUrl, rawCredential(c2, { type: 'hash', hash }, SOURCE)]])
    expectOneSettled(result, s.handlerCalls(), sim.counters.broadcasts - before, 0)
  })

  // Automates: TC-ST-029
  test('TC-ST-029 variant D as B, against two server instances sharing one store', async () => {
    const sim = node(); const store = Store.memory()
    const s1 = await server(sim, { store }); const s2 = await server(sim, { store })
    const challenge = await challengeOf(s1)
    const result = await race([[s1.resourceUrl, await transaction(challenge)], [s2.resourceUrl, await transaction(challenge)]])
    expectOneSettled(result, s1.handlerCalls() + s2.handlerCalls(), sim.counters.broadcasts, 1)
    // The losing request must have reached the shared reservation, not failed on the challenge at the other instance.
    for (const loser of result.others) {
      const p = await problem(loser)
      expect.soft(p.type, `step 4: the losing instance recognized the challenge (detail: ${p.detail})`).not.toBe(problemType('invalid-challenge'))
    }
  })

  // Automates: TC-ST-029
  test('TC-ST-029 variant E sponsored attempts from one payer are handled one at a time', async () => {
    const sim = node(); const s = await server(sim, { credentialTypes: ['transaction'], extra: sponsorshipConfig(toBase58Address(recipient)) })
    const { response, wire } = await getRawChallenge(s.resourceUrl)
    expect(response.status, 'step 1: 402').toBe(402)
    expect(wire!.request.methodDetails.resourceSponsor, 'step 1: methodDetails.resourceSponsor = true (SDK must support resource sponsorship)').toBe(true)
    expect.fail('TC-ST-029 E is not automated yet: automate it once the SDK exposes resource sponsorship (issue 06)')
  })
})
