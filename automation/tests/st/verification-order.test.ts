// ST: common verification steps run in order, before any type-specific work (SYS-401, SYS-701). No network, no funds.
// Manual test case: ../../../tests/TC-ST-TRON-method.md (TC-ST-022)
import { afterEach, describe, expect, test } from 'vitest'
import { startServer, type TestServer } from '../../src/server.js'
import { alterCredential, createClientMethod, getChallenge, getRawChallenge, rawCredential, sourceDid } from '../../src/client.js'
import { chainId, payer, permit2Simulation, recipient, signedTransaction, simulatedTransport, testAddress, token, transferData } from '../../src/sim.js'
import { paymentChallenges, problem, problemType, receipt } from '../../src/wire.js'
import { PERMIT2 } from '../../src/networks.js'
import { toBase58Address, type TronTransport } from '../../src/sdk.js'
import { b64url } from '../../src/binding.js'

const servers: TestServer[] = []
afterEach(async () => { await Promise.all(servers.splice(0).map(s => s.close())) })

const AMOUNT = '1000000'
const SOURCE = sourceDid(chainId, toBase58Address(payer))
/** Transport calls that belong to type-specific verification (inspection, simulation, node reads) or settlement. */
const TYPE_SPECIFIC = ['inspectTransaction', 'call', 'checkTransfer', 'checkReferenceBlock', 'info', 'broadcast', 'send', 'signTransaction'] as const

function spied(transport: TronTransport) {
  const calls: Record<string, number> = Object.fromEntries(TYPE_SPECIFIC.map(n => [n, 0]))
  const proxy = new Proxy(transport, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver)
      if (typeof value !== 'function' || !(TYPE_SPECIFIC as readonly string[]).includes(prop as string)) return value
      return (...args: unknown[]) => { calls[prop as string]!++; return value.apply(target, args) }
    },
  })
  return { transport: proxy, snapshot: () => ({ ...calls }) }
}

async function setup() {
  const sim = simulatedTransport()
  const spy = spied(sim.transport)
  const server = await startServer({ transport: spy.transport, currency: token, recipient, amount: AMOUNT, credentialTypes: ['transaction'],
    confirmation: { timeoutMs: 50, pollIntervalMs: 1 } })
  servers.push(server)
  return { sim, spy, server }
}

/**
 * Server S: its route offers one split with credentialTypes ["permit2", "transaction"] (the SDK accepts this
 * configuration), so its challenges pass the type step and the route check for a transaction credential, and
 * only the splits step can reject it. A hand-built challenge would not do: mppx checks the echoed
 * methodDetails against the route before the SDK runs.
 */
async function setupSplits() {
  const sim = permit2Simulation()
  const spy = spied(sim.server)
  const types = ['permit2', 'transaction'] as const
  const server = await startServer({ transport: spy.transport, currency: token, recipient, amount: AMOUNT, credentialTypes: [...types],
    permit2: { spender: sim.spender }, confirmation: { timeoutMs: 50, pollIntervalMs: 1 },
    route: { methodDetails: { chainId, credentialTypes: [...types], permit2Address: PERMIT2.nile, spender: sim.spender,
      splits: [{ recipient: toBase58Address(testAddress('6')), amount: '1' }] } } })
  servers.push(server)
  return { sim, spy, server }
}
const splitsChallenge = async (server: TestServer) => (await getRawChallenge(server.resourceUrl)).challenge!

const transactionPayload = async (to = recipient) => ({ type: 'transaction', signature: await signedTransaction(token, transferData(to, BigInt(AMOUNT)), 7) })
const hashPayload = { type: 'hash', hash: 'ab'.repeat(32) }
const changeAmount = (authorization: string) => alterCredential(authorization, c => { (c.challenge as any).request = { ...(c.challenge.request as any), amount: '999999' } })

type Ctx = Awaited<ReturnType<typeof setup>>
/** [variant, label, expected problem type, uses server S, credential builder] */
const variants: Array<[string, string, string, boolean, (ctx: Pick<Ctx, 'server'>) => Promise<string>]> = [
  ['A', 'decode fails (not JSON)', 'malformed-credential', false, async () => `Payment ${b64url('this is not JSON')}`],
  ['B', 'hash credential against a transaction-only challenge (type not accepted)', 'invalid-payload', false,
    async ({ server }) => rawCredential((await getRawChallenge(server.resourceUrl)).challenge!, hashPayload, SOURCE)],
  ['C', 'echoed request amount changed (binding)', 'invalid-challenge', false,
    async ({ server }) => changeAmount(rawCredential((await getRawChallenge(server.resourceUrl)).challenge!, await transactionPayload(), SOURCE))],
  ['D', 'transaction credential for splits challenge S (splits require permit2)', 'invalid-payload', true,
    async ({ server }) => rawCredential(await splitsChallenge(server), await transactionPayload(), SOURCE)],
  ['E', 'type not accepted and binding changed: the binding step decides (D27)', 'invalid-challenge', false,
    async ({ server }) => changeAmount(rawCredential((await getRawChallenge(server.resourceUrl)).challenge!, hashPayload, SOURCE))],
  ['F', 'binding changed on challenge S: the binding step decides before the splits step', 'invalid-challenge', true,
    async ({ server }) => changeAmount(rawCredential(await splitsChallenge(server), await transactionPayload(), SOURCE))],
  ['G', 'challenge S with a transfer to another recipient: the splits step decides before transaction verification', 'invalid-payload', true,
    async ({ server }) => rawCredential(await splitsChallenge(server), await transactionPayload(testAddress('7')), SOURCE)],
  ['I', 'unknown payload.type and binding changed: the binding step decides before the type check (D27)', 'invalid-challenge', false,
    async ({ server }) => changeAmount(rawCredential((await getRawChallenge(server.resourceUrl)).challenge!, { type: 'bogus' }, SOURCE))],
]

describe('Common verification steps run in order (ST)', () => {
  for (const [variant, label, type, onS, build] of variants) {
    // Automates: TC-ST-022
    test(`TC-ST-022 variant ${variant} ${label}: 402 ${type}, no type-specific work`, async () => {
      const ctx = onS ? await setupSplits() : await setup()
      const authorization = await build(ctx)
      const before = ctx.spy.snapshot()
      const response = await fetch(ctx.server.resourceUrl, { headers: { authorization } })
      const after = ctx.spy.snapshot()
      const p = await problem(response)
      expect.soft(response.status, 'step 3: 402').toBe(402)
      expect.soft(p.type, `step 3: problem type ${type} (detail: ${p.detail})`).toBe(problemType(type))
      expect.soft(paymentChallenges(response).length, 'step 3: fresh Payment challenge').toBe(1)
      expect.soft(receipt(response), 'step 3: no Payment-Receipt').toBeUndefined()
      for (const name of TYPE_SPECIFIC) expect.soft(after[name]! - before[name]!, `step 3: no ${name} call`).toBe(0)
    })
  }

  // Automates: TC-ST-022
  test('TC-ST-022 variant H valid transaction credential reaches type-specific verification (control)', async () => {
    const { spy, server, sim } = await setup()
    const method = createClientMethod({ transport: sim.transport, chainId, currency: token, recipients: [recipient], maxAtomicAmount: AMOUNT })
    const { challenge } = await getChallenge(server.resourceUrl, method)
    const authorization = await method.createCredential({ challenge: challenge! })
    const before = spy.snapshot()
    const response = await fetch(server.resourceUrl, { headers: { authorization } })
    const after = spy.snapshot()
    expect.soft(response.status, 'step 3: 200').toBe(200)
    expect.soft(receipt(response)?.status, 'step 3: Payment-Receipt').toBe('success')
    expect.soft(after.inspectTransaction! - before.inspectTransaction!, 'step 3: transaction inspected').toBeGreaterThan(0)
    expect.soft(after.broadcast! - before.broadcast!, 'step 3: broadcast once').toBe(1)
  })

  // Automates: TC-ST-022
  test('TC-ST-022 variant J consumed challenge with a type it does not accept: the type step decides before replay', async () => {
    const { spy, server, sim } = await setup()
    const method = createClientMethod({ transport: sim.transport, chainId, currency: token, recipients: [recipient], maxAtomicAmount: AMOUNT })
    const { challenge } = await getChallenge(server.resourceUrl, method)
    const paid = await fetch(server.resourceUrl, { headers: { authorization: await method.createCredential({ challenge: challenge! }) } })
    expect(paid.status, 'step 1: the challenge is consumed by a successful payment').toBe(200)
    const authorization = rawCredential(challenge!, hashPayload, SOURCE)
    const before = spy.snapshot()
    const response = await fetch(server.resourceUrl, { headers: { authorization } })
    const after = spy.snapshot()
    const p = await problem(response)
    expect.soft(response.status, 'step 3: 402').toBe(402)
    expect.soft(p.detail ?? '', 'step 3: rejected by the type step, not by replay').not.toMatch(/used|consumed|unknown|reserved/i)
    expect.soft(p.type, `step 3: problem type invalid-payload (detail: ${p.detail})`).toBe(problemType('invalid-payload'))
    expect.soft(paymentChallenges(response).length, 'step 3: fresh Payment challenge').toBe(1)
    expect.soft(receipt(response), 'step 3: no Payment-Receipt').toBeUndefined()
    for (const name of TYPE_SPECIFIC) expect.soft(after[name]! - before[name]!, `step 3: no ${name} call`).toBe(0)
  })

  // Automates: TC-ST-022
  test('TC-ST-022 variant K hash credential for splits challenge S: the type step decides before the splits step', async () => {
    const { spy, server } = await setupSplits()
    const authorization = rawCredential(await splitsChallenge(server), hashPayload, SOURCE)
    const before = spy.snapshot()
    const response = await fetch(server.resourceUrl, { headers: { authorization } })
    const after = spy.snapshot()
    const p = await problem(response)
    expect.soft(response.status, 'step 3: 402').toBe(402)
    expect.soft(p.detail ?? '', 'step 3: rejected by the type step, not by the splits step').toMatch(/not advertised|not accepted/i)
    expect.soft(p.type, `step 3: problem type invalid-payload (detail: ${p.detail})`).toBe(problemType('invalid-payload'))
    expect.soft(paymentChallenges(response).length, 'step 3: fresh Payment challenge').toBe(1)
    expect.soft(receipt(response), 'step 3: no Payment-Receipt').toBeUndefined()
    for (const name of TYPE_SPECIFIC) expect.soft(after[name]! - before[name]!, `step 3: no ${name} call`).toBe(0)
  })
})
