// ST: the client echoes the challenge object (SYS-302). No network, no funds.
// Manual test case: ../../../tests/TC-ST-TRON-method.md (TC-ST-019)
import { afterEach, describe, expect, test } from 'vitest'
import { Challenge } from 'mppx'
import { startServer, TEST_SECRET, type ServerOptions, type TestServer } from '../../src/server.js'
import { createClientMethod, decodeCredential, serverSignedChallenge } from '../../src/client.js'
import { chainId, recipient, simulatedTransport, token } from '../../src/sim.js'
import { onlyChallenge, type WireChallenge } from '../../src/wire.js'

const servers: TestServer[] = []
afterEach(async () => { await Promise.all(servers.splice(0).map(s => s.close())) })
const DIGEST = 'sha-256=:X48E9qOokqqrvdts8nOJRJN3OWDUoyWxBf7kbu9DBPE=:'

async function setup(options: Partial<ServerOptions>) {
  const sim = simulatedTransport()
  const server = await startServer({ transport: sim.transport, currency: token, recipient, amount: '1000000', ...options })
  servers.push(server)
  const method = createClientMethod({ transport: sim.transport, chainId, currency: token, recipients: [recipient], maxAtomicAmount: '1000000' })
  return { server, method }
}

/** Steps 2-3: the client's credential for the challenge as sent on the wire, and its decoded echoed challenge. */
async function echo(method: Awaited<ReturnType<typeof setup>>['method'], wireHeader: string) {
  const response = new Response(null, { status: 402, headers: { 'www-authenticate': wireHeader } })
  const wire = onlyChallenge(response.clone())
  const credential = await method.createCredential({ challenge: Challenge.fromResponse(response, { methods: [method] }) })
  return { wire, echoed: decodeCredential(credential).challenge }
}

function expectCoreFields(wire: WireChallenge, echoed: Record<string, any>) {
  for (const field of ['id', 'realm', 'method', 'intent', 'request'] as const)
    expect.soft(echoed[field], `step 3: ${field} echoed unchanged`).toBe(wire.params[field])
  for (const field of ['expires', 'opaque'] as const)
    if (wire.params[field] !== undefined) expect.soft(echoed[field], `step 3: ${field} echoed unchanged`).toBe(wire.params[field])
}

describe('Client echoes the challenge object (ST)', () => {
  // Automates: TC-ST-019
  test('TC-ST-019 variant A description is echoed', async () => {
    const { server, method } = await setup({ route: { description: 'tc-st-019' } })
    const { wire, echoed } = await echo(method, (await fetch(server.resourceUrl)).headers.get('www-authenticate')!)
    expectCoreFields(wire, echoed)
    expect.soft(wire.params.description, 'precondition: challenge has a description').toBe('tc-st-019')
    expect.soft(echoed.description, 'step 3: description echoed').toBe(wire.params.description)
  })

  // Automates: TC-ST-019
  test('TC-ST-019 variant B header is echoed', async () => {
    const { server, method } = await setup({ mppx: { requiresAuth: true } })
    const { wire, echoed } = await echo(method, (await fetch(server.resourceUrl)).headers.get('www-authenticate')!)
    expectCoreFields(wire, echoed)
    expect.soft(wire.params.header, 'precondition: challenge has header').toBe('Payment-Authorization')
    expect.soft(echoed.header, 'step 3: header echoed').toBe('Payment-Authorization')
  })

  // Automates: TC-ST-019
  test('TC-ST-019 variant C no header or description is added when the challenge has none', async () => {
    const { server, method } = await setup({ route: { description: undefined } })
    const { wire, echoed } = await echo(method, (await fetch(server.resourceUrl)).headers.get('www-authenticate')!)
    expectCoreFields(wire, echoed)
    expect.soft(wire.params, 'precondition: challenge has neither header nor description').not.toHaveProperty('header')
    expect.soft(wire.params, 'precondition: challenge has neither header nor description').not.toHaveProperty('description')
    expect.soft(echoed, 'step 3: no header field added').not.toHaveProperty('header')
    expect.soft(echoed, 'step 3: no description field added').not.toHaveProperty('description')
  })

  // Automates: TC-ST-019
  test('TC-ST-019 variant D digest is echoed', async () => {
    // The server never sends digest, so the challenge is built by hand and signed with the server secret.
    const { server, method } = await setup({})
    const issued = onlyChallenge(await fetch(server.resourceUrl))
    const challenge = serverSignedChallenge(issued, issued.request, TEST_SECRET, { digest: DIGEST })
    const { wire, echoed } = await echo(method, Challenge.serialize(challenge))
    expectCoreFields(wire, echoed)
    expect.soft(wire.params.digest, 'precondition: challenge has a digest').toBe(DIGEST)
    expect.soft(echoed.digest, 'step 3: digest echoed').toBe(DIGEST)
  })
})
