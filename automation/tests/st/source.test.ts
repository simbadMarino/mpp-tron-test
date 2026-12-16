// ST: source identifies the payer (SYS-303). No network, no funds.
// Manual test case: ../../../tests/TC-ST-TRON-method.md (TC-ST-020)
import { afterEach, describe, expect, test } from 'vitest'
import { Challenge } from 'mppx'
import { startServer, type TestServer } from '../../src/server.js'
import { createClientMethod, decodeCredential } from '../../src/client.js'
import { chainId, payer, permit2Simulation, recipient, testAddress, token, withClientSend } from '../../src/sim.js'
import { paymentChallenges, receipt } from '../../src/wire.js'
import { decodePaymentValue, encodePaymentValue } from '../../src/binding.js'
import { PERMIT2 } from '../../src/networks.js'
import { toBase58Address } from '../../src/sdk.js'

const servers: TestServer[] = []
afterEach(async () => { await Promise.all(servers.splice(0).map(s => s.close())) })

const P = toBase58Address(payer)
const Q = toBase58Address(testAddress('6'))
const NILE_HEX = `0x${chainId.toString(16)}` // 0xcd8690dc
const MAINNET = 728126428
type Type = 'transaction' | 'hash' | 'permit2'

/** A server and SDK client for one credential type, on the offline Permit2-capable simulator. */
async function setup(type: Type) {
  const sim = permit2Simulation()
  const server = await startServer({ transport: type === 'permit2' ? sim.server : sim.transport, currency: token, recipient, amount: '1000000',
    credentialTypes: [type], confirmation: { timeoutMs: 50, pollIntervalMs: 1 },
    ...(type === 'hash' ? { hashPayer: P } : {}),
    ...(type === 'permit2' ? { permit2: { spender: sim.spender },
      route: { methodDetails: { chainId, credentialTypes: ['permit2'], permit2Address: PERMIT2.nile, spender: sim.spender } } } : {}) })
  servers.push(server)
  const transport = type === 'permit2' ? sim.client : type === 'hash' ? withClientSend(sim) : sim.transport
  const method = createClientMethod({ transport, chainId, currency: token, recipients: [recipient], maxAtomicAmount: '1000000',
    credentialTypes: [type], ...(type === 'permit2' ? { permit2: { spender: sim.spender } } : {}) })
  const credential = await method.createCredential({ challenge: Challenge.fromResponse(await fetch(server.resourceUrl), { methods: [method] }) })
  return { sim, server, credential }
}

describe('Client sends source (ST)', () => {
  const clients: Array<[string, Type, string]> = [['A', 'permit2', 'MUST'], ['B', 'transaction', 'SHOULD'], ['C', 'hash', 'SHOULD']]
  for (const [variant, type, level] of clients) {
    // Automates: TC-ST-020
    test(`TC-ST-020 variant ${variant} client ${type} credential carries source did:pkh:tron:<decimal chainId>:<payer> (${level})`, async () => {
      const { credential } = await setup(type)
      expect(decodeCredential(credential).source, `step 1: source (${level})`).toBe(`did:pkh:tron:${chainId}:${P}`)
    })
  }
})

describe('Server checks source (ST)', () => {
  const servers: Array<[string, Type, string, string, boolean]> = [
    ['D', 'permit2', 'hex chain reference (deprecated alias) is accepted', `did:pkh:tron:${NILE_HEX}:${P}`, true],
    ['E', 'transaction', 'hex chain reference (deprecated alias) is accepted', `did:pkh:tron:${NILE_HEX}:${P}`, true],
    ['F', 'permit2', 'another chain is rejected', `did:pkh:tron:${MAINNET}:${P}`, false],
    ['G', 'transaction', 'another chain is rejected', `did:pkh:tron:${MAINNET}:${P}`, false],
    ['H', 'permit2', 'an address that is not the signer is rejected', `did:pkh:tron:${chainId}:${Q}`, false],
  ]
  for (const [variant, type, label, source, accepted] of servers) {
    // Automates: TC-ST-020
    test(`TC-ST-020 variant ${variant} server, ${type}: source with ${label}`, async () => {
      const { sim, server, credential } = await setup(type)
      const before = sim.counters.broadcasts
      const changed = encodePaymentValue({ ...decodePaymentValue(credential), source })
      const response = await fetch(server.resourceUrl, { headers: { authorization: changed } })
      if (accepted) {
        expect.soft(response.status, 'step 2: 200 (hex chain reference normalized)').toBe(200)
        expect.soft(receipt(response)?.status, 'step 2: Payment-Receipt').toBe('success')
        expect.soft(sim.counters.broadcasts - before, 'step 3: broadcast once').toBe(1)
      } else {
        expect.soft(response.status, 'step 2: 402').toBe(402)
        expect.soft(paymentChallenges(response).length, 'step 2: fresh Payment challenge').toBe(1)
        expect.soft(receipt(response), 'step 2: no Payment-Receipt').toBeUndefined()
        expect.soft(sim.counters.broadcasts - before, 'step 3: nothing broadcast').toBe(0)
      }
    })
  }

  // Automates: TC-ST-020
  // Skipped: authorization is R3 and no EIP-3009 token is configured (see TC-SIT-011). Enable when SYS-208 is in scope.
  test.skip('TC-ST-020 variant I server, authorization: source with an address that is not the signer is rejected', () => {})
})
