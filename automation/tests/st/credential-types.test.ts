// ST: default and enforced credential types (SYS-206, SYS-701). No network, no funds.
// Manual test case: ../../../tests/TC-ST-TRON-method.md (TC-ST-015)
import { afterEach, describe, expect, test } from 'vitest'
import { Challenge } from 'mppx'
import { startServer, TEST_SECRET, type TestServer } from '../../src/server.js'
import { createClientMethod, decodeCredential, getChallenge, rawCredential, serverSignedChallenge } from '../../src/client.js'
import { chainId, payer, permit2Simulation, recipient, simulatedTransport, token, transferData, withClientSend } from '../../src/sim.js'
import { onlyChallenge, paymentChallenges, problem, receipt } from '../../src/wire.js'
import { PERMIT2 } from '../../src/networks.js'
import { toBase58Address } from '../../src/sdk.js'

const servers: TestServer[] = []
afterEach(async () => { await Promise.all(servers.splice(0).map(s => s.close())) })
const track = (server: TestServer) => { servers.push(server); return server }
const KNOWN_TYPES = ['permit2', 'authorization', 'transaction', 'hash']
const client = (transport: Parameters<typeof createClientMethod>[0]['transport'], extra: Partial<Parameters<typeof createClientMethod>[0]> = {}) =>
  createClientMethod({ transport, chainId, currency: token, recipients: [recipient], maxAtomicAmount: '1000000', ...extra })

describe('Default and enforced credential types (ST)', () => {
  // Automates: TC-ST-015
  test('TC-ST-015 variant A server without configured credential types accepts transaction (MUST) and hash (SHOULD)', async () => {
    const sim = simulatedTransport()
    // authorizeHash (here hashPayer) is what an application must configure for any hash charge.
    const server = track(await startServer({ transport: sim.transport, currency: token, recipient, amount: '1000000',
      credentialTypes: null, hashPayer: toBase58Address(payer), confirmation: { timeoutMs: 50, pollIntervalMs: 1 } }))
    const types: string[] = onlyChallenge(await fetch(server.resourceUrl)).request.methodDetails.credentialTypes ?? []
    expect.soft(types.filter(t => !KNOWN_TYPES.includes(t)), 'step 1: only known credential types').toEqual([])
    expect.soft(types, 'step 1: transaction advertised (MUST)').toContain('transaction')
    expect.soft(types, 'step 1: hash advertised (SHOULD)').toContain('hash')

    const transactionClient = client(sim.transport)
    const { challenge } = await getChallenge(server.resourceUrl, transactionClient)
    const paid = await fetch(server.resourceUrl, { headers: { authorization: await transactionClient.createCredential({ challenge: challenge! }) } })
    expect.soft(paid.status, 'step 1: transaction credential accepted (MUST)').toBe(200)
    expect.soft(receipt(paid)?.status, 'step 1: transaction receipt').toBe('success')

    const hashClient = client(withClientSend(sim), { credentialTypes: ['hash'] })
    const second = await getChallenge(server.resourceUrl, hashClient)
    let hashResponse: Response | undefined
    try { hashResponse = await fetch(server.resourceUrl, { headers: { authorization: await hashClient.createCredential({ challenge: second.challenge! }) } }) }
    catch { /* the client cannot pay with hash when the challenge does not offer it */ }
    expect.soft(hashResponse?.status, 'step 1: hash credential accepted (SHOULD)').toBe(200)
    expect.soft(hashResponse && receipt(hashResponse)?.status, 'step 1: hash receipt (SHOULD)').toBe('success')
  })

  // Automates: TC-ST-015
  test('TC-ST-015 variant B credentials of types the challenge does not offer are rejected with 402 and a problem type', async () => {
    const sim = permit2Simulation()
    const server = track(await startServer({ transport: sim.transport, currency: token, recipient, amount: '1000000',
      credentialTypes: ['transaction'], confirmation: { timeoutMs: 50, pollIntervalMs: 1 } }))
    // Well-formed payloads of the other types: a confirmed transfer for hash, and a permit2 payload signed for a
    // permit2 challenge with the same terms (another server), re-sent against the transaction-only challenge.
    const hash = (await sim.transport.broadcast(await sim.transport.signTransaction(token, transferData()))).replace(/^0x/, '')
    const permit2Server = track(await startServer({ transport: sim.server, currency: token, recipient, amount: '1000000',
      credentialTypes: ['permit2'], permit2: { spender: sim.spender },
      route: { methodDetails: { chainId, credentialTypes: ['permit2'], permit2Address: PERMIT2.nile, spender: sim.spender } } }))
    const permit2Client = client(sim.client, { credentialTypes: ['permit2'], permit2: { spender: sim.spender } })
    const permit2Challenge = Challenge.fromResponse(await fetch(permit2Server.resourceUrl), { methods: [permit2Client] })
    const permit2Payload = decodeCredential(await permit2Client.createCredential({ challenge: permit2Challenge })).payload
    const broadcastsBefore = sim.counters.broadcasts

    for (const [label, payload] of [['hash', { type: 'hash', hash }], ['permit2', permit2Payload]] as const) {
      const challenge = Challenge.fromResponse(await fetch(server.resourceUrl))
      const response = await fetch(server.resourceUrl, { headers: { authorization: rawCredential(challenge, payload as Record<string, unknown>, `did:pkh:tron:${chainId}:${toBase58Address(payer)}`) } })
      const details = await problem(response)
      expect.soft(response.status, `step 2 (${label}): 402`).toBe(402)
      expect.soft(paymentChallenges(response).length, `step 2 (${label}): fresh Payment challenge`).toBe(1)
      expect.soft(details.type, `step 2 (${label}): payment problem type (SYS-701)`).toMatch(/^https:\/\/paymentauth\.org\/problems\//)
      expect.soft(receipt(response), `step 2 (${label}): no Payment-Receipt`).toBeUndefined()
    }
    expect.soft(sim.counters.broadcasts - broadcastsBefore, 'step 2: nothing broadcast').toBe(0)
  })

  // Automates: TC-ST-015
  test('TC-ST-015 variant C client given a challenge without credentialTypes pays with transaction or hash only', async () => {
    const sim = simulatedTransport()
    const server = track(await startServer({ transport: sim.transport, currency: token, recipient, amount: '1000000' }))
    const issued = onlyChallenge(await fetch(server.resourceUrl))
    const { credentialTypes: _omitted, ...methodDetails } = issued.request.methodDetails
    const challenge = serverSignedChallenge(issued, { ...issued.request, methodDetails }, TEST_SECRET)
    let type: string | undefined
    try { type = decodeCredential(await client(sim.transport).createCredential({ challenge })).payload.type } catch { /* refused */ }
    expect(['transaction', 'hash'], 'step 3: credential type').toContain(type)
  })
})
