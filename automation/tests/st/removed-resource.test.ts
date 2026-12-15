// ST: a valid credential for a resource that no longer exists (SYS-128). No network, no funds.
// Manual test case: ../../../tests/TC-ST-TRON-method.md (TC-ST-012)
import { afterEach, describe, expect, test } from 'vitest'
import { startServer, type CredentialType, type TestServer } from '../../src/server.js'
import { createClientMethod, getChallenge } from '../../src/client.js'
import { chainId, payer, recipient, simulatedTransport, token } from '../../src/sim.js'
import { paymentChallenges, receipt } from '../../src/wire.js'
import { toBase58Address } from '../../src/sdk.js'

const servers: TestServer[] = []
afterEach(async () => { await Promise.all(servers.splice(0).map(s => s.close())) })

async function setup(type: CredentialType) {
  const sim = simulatedTransport()
  const server = await startServer({ transport: sim.transport, currency: token, recipient, amount: '1000000',
    credentialTypes: [type], ...(type === 'hash' ? { hashPayer: toBase58Address(payer) } : {}),
    route: { expires: new Date(Date.now() + 10 * 60_000).toISOString() },
    confirmation: { timeoutMs: 50, pollIntervalMs: 1 } })
  servers.push(server)
  // Hash credentials: the client broadcasts its own transfer. Only the client gets a working send; the
  // server's transport keeps the simulator's guard, so a server-side send would still fail the test.
  const clientTransport = type !== 'hash' ? sim.transport : { ...sim.transport,
    send: async (to, data, _from, onPrepared) => {
      const signed = await sim.transport.signTransaction(to, data)
      const hash = (await sim.transport.inspectTransaction(signed)).hash
      await onPrepared?.(hash)
      return sim.transport.broadcast(signed)
    } } as typeof sim.transport
  const method = createClientMethod({ transport: clientTransport, chainId, currency: token, recipients: [recipient],
    maxAtomicAmount: '1000000', credentialTypes: [type] })
  return { sim, server, method }
}

describe('Valid credential for a removed resource (ST)', () => {
  // Automates: TC-ST-012
  test.each([
    ['A', 'transaction' as const, 0, 1],
    ['B', 'hash' as const, 1, 1],
  ])('TC-ST-012 variant %s (%s) removed resource: 404/410 without challenge or receipt; credential stays unconsumed',
    async (_variant, type, broadcastsAfterDenial, broadcastsAfterRetry) => {
      const { sim, server, method } = await setup(type)
      const { challenge } = await getChallenge(server.resourceUrl, method)
      expect(challenge, 'step 1: 402 challenge').toBeDefined()
      const credential = await method.createCredential({ challenge: challenge! })
      server.setRemoved(true)
      const denied = await fetch(server.resourceUrl, { headers: { authorization: credential } })
      expect.soft([404, 410], 'step 4: 404 or 410').toContain(denied.status)
      expect.soft(paymentChallenges(denied).length, 'step 4: no Payment challenge').toBe(0)
      expect.soft(denied.headers.get('payment-receipt'), 'step 4: no Payment-Receipt header').toBeNull()
      expect.soft(sim.counters.broadcasts, 'step 5: broadcast count (nothing settled by the server)').toBe(broadcastsAfterDenial)
      expect.soft(server.handlerCalls(), 'step 5: resource not delivered').toBe(0)
      server.setRemoved(false)
      const retry = await fetch(server.resourceUrl, { headers: { authorization: credential } })
      expect.soft(retry.status, 'step 6: same credential after restore: 200 (not consumed)').toBe(200)
      expect.soft(receipt(retry)?.status, 'step 6: receipt status').toBe('success')
      expect.soft(sim.counters.broadcasts, 'step 6: broadcast count').toBe(broadcastsAfterRetry)
      if (type === 'hash') {
        const sent = JSON.parse(Buffer.from(credential.slice('Payment '.length), 'base64url').toString()).payload.hash
        expect.soft(receipt(retry)?.reference, 'step 6: receipt reference is the client transaction ID').toBe(sent)
      }
    })
})
