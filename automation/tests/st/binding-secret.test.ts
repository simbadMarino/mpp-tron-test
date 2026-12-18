// ST: the challenge-binding secret stays server-side and survives rotation (SYS-803). No network, no funds.
// Manual test case: ../../../tests/TC-ST-TRON-method.md (TC-ST-031)
import { afterEach, describe, expect, test } from 'vitest'
import { Challenge, Store } from 'mppx'
import { startServer, type ServerOptions, type TestServer } from '../../src/server.js'
import { alterCredential, createClientMethod } from '../../src/client.js'
import { chainId, recipient, simulatedTransport, token } from '../../src/sim.js'
import { receipt } from '../../src/wire.js'
import { captureOutput, leaks, responseText, textForms } from '../../src/capture.js'

const servers: TestServer[] = []
afterEach(async () => { await Promise.all(servers.splice(0).map(s => s.close())) })

const S1 = 'tc-st-031-binding-secret-one-4b7e91'
const S2 = 'tc-st-031-binding-secret-two-a03c55'
const REALM = 'binding-secret.test'

async function server(sim: ReturnType<typeof simulatedTransport>, secretKey: string, extra: Partial<ServerOptions> = {}) {
  const s = await startServer({ transport: sim.transport, currency: token, recipient, amount: '1000000', secretKey,
    confirmation: { timeoutMs: 50, pollIntervalMs: 1 }, mppx: { realm: REALM }, ...extra })
  servers.push(s)
  return s
}

const client = (sim: ReturnType<typeof simulatedTransport>) =>
  createClientMethod({ transport: sim.transport, chainId, currency: token, recipients: [recipient], maxAtomicAmount: '1000000' })

describe('Challenge-binding secret stays server-side and survives rotation (ST)', () => {
  // Automates: TC-ST-031
  test('TC-ST-031 variant A the binding secret appears in no response, header, error or log', async () => {
    const sim = simulatedTransport(); const s = await server(sim, S1); const method = client(sim)
    const seen: string[] = []
    const capture = captureOutput()
    try {
      const paid = async (change?: (credential: string) => string) => {
        const first = await fetch(s.resourceUrl)
        seen.push(await responseText(first))
        const credential = await method.createCredential({ challenge: Challenge.fromResponse(first, { methods: [method] }) })
        seen.push(await responseText(await fetch(s.resourceUrl, { headers: { authorization: change ? change(credential) : credential } })))
      }
      await paid()
      await paid(c => alterCredential(c, x => { x.challenge = { ...x.challenge, realm: 'other.example' } }))
      seen.push(await responseText(await fetch(s.resourceUrl, { headers: { authorization: `Payment ${Buffer.from('not json').toString('base64url')}` } })))
    } catch (error) { seen.push(String(error)) }
    finally { capture.stop() }
    expect.soft(leaks([capture.text(), ...seen].join('\n'), { S1: textForms(S1) }), 'step 1: S1 appears nowhere').toEqual([])
  })

  // Automates: TC-ST-031
  test('TC-ST-031 variant B a challenge issued under S1 still verifies after rotation to S2, before it expires', async () => {
    const sim = simulatedTransport(); const store = Store.memory(); const method = client(sim)
    const s1 = await server(sim, S1, { store })
    const c1 = Challenge.fromResponse(await fetch(s1.resourceUrl), { methods: [method] })
    await s1.close(); servers.splice(servers.indexOf(s1), 1)
    // mppx takes one secretKey and has no setting for a previous one: S2 is the only secret the restarted server knows.
    const s2 = await server(sim, S2, { store })
    expect(Date.parse(c1.expires!), 'step 2: C1 has not expired').toBeGreaterThan(Date.now())
    const response = await fetch(s2.resourceUrl, { headers: { authorization: await method.createCredential({ challenge: c1 }) } })
    const body = response.status === 200 ? '' : ` (${await response.clone().text()})`
    expect.soft(response.status, `step 2: 200 after rotation${body}`).toBe(200)
    expect.soft(receipt(response)?.status, 'step 2: Payment-Receipt').toBe('success')
  })

  // Automates: TC-ST-031
  test('TC-ST-031 variant C a challenge issued under S2 is paid on the restarted server (control)', async () => {
    const sim = simulatedTransport(); const store = Store.memory(); const method = client(sim)
    const s1 = await server(sim, S1, { store })
    await s1.close(); servers.splice(servers.indexOf(s1), 1)
    const s2 = await server(sim, S2, { store })
    const c2 = Challenge.fromResponse(await fetch(s2.resourceUrl), { methods: [method] })
    const response = await fetch(s2.resourceUrl, { headers: { authorization: await method.createCredential({ challenge: c2 }) } })
    expect.soft(response.status, 'step 3: 200').toBe(200)
    expect.soft(receipt(response)?.status, 'step 3: Payment-Receipt').toBe('success')
  })
})
