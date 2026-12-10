// SIT: challenge issuance. These cases make no payment and need no wallet: the server issues
// 402 challenges for a public network endpoint. See tests/TC-SIT-TRON-method.md.
import { afterEach, describe, expect, test } from 'vitest'
import { createPayment, startServer, type TestServer } from '../../src/server.js'
import { MAINNET_USDT, NILE_USDT, networks, type NetworkName } from '../../src/networks.js'
import { onlyChallenge } from '../../src/wire.js'
import { recipient as simRecipient } from '../../src/sim.js'
import { toBase58Address } from '../../src/sdk.js'
import { expectStartupRefused } from '../../src/sit.js'

const recipient = process.env.RECIPIENT_ADDRESS || toBase58Address(simRecipient)
const SHASTA_USDT = process.env.SHASTA_USDT || 'TG3XXyExBkPp9nzdajDZsozEu4BkaSJozs'
const currency: Record<NetworkName, string> = { nile: NILE_USDT, shasta: SHASTA_USDT, mainnet: MAINNET_USDT }

let server: TestServer | undefined
afterEach(async () => { await server?.close(); server = undefined })

/** Steps and expected result shared by TC-SIT-001..003: one unpaid request gets a challenge for the network. */
async function issuesChallenge(network: NetworkName) {
  server = await startServer({ network, currency: currency[network], recipient, amount: '1500000' })
  const response = await fetch(server.resourceUrl)
  expect(response.status).toBe(402)
  expect(response.headers.get('cache-control')).toContain('no-store')
  const challenge = onlyChallenge(response)
  expect(challenge.params.method).toBe('tron')
  expect(challenge.params.intent).toBe('charge')
  expect(challenge.request.methodDetails.chainId).toBe(networks[network].chainId)
  return challenge
}

describe('Supported networks issue challenges', () => {
  // Automates: TC-SIT-001
  test('TC-SIT-001 server issues a challenge on nile', async () => {
    await issuesChallenge('nile')
  })

  // Automates: TC-SIT-002
  test('TC-SIT-002 variant A: server issues a challenge on shasta', async () => {
    const challenge = await issuesChallenge('shasta')
    expect(challenge.request.methodDetails.credentialTypes).not.toContain('permit2')
    expect(challenge.request.methodDetails.permit2Address).toBeUndefined()
    expect(challenge.request.methodDetails.splits).toBeUndefined()
  })

  // Automates: TC-SIT-002
  test('TC-SIT-002 variant B: permit2 cannot be configured on Shasta (no Permit2 deployment)', () => {
    expect(() => createPayment({
      network: 'shasta', currency: SHASTA_USDT, recipient, amount: '1500000',
      credentialTypes: ['permit2'], permit2: { spender: recipient }
    })).toThrow()
  })

  // Automates: TC-SIT-003
  test('TC-SIT-003 server issues a challenge on mainnet', async () => {
    await issuesChallenge('mainnet')
  })
})

describe('Unsupported or mismatched network', () => {
  // Automates: TC-SIT-004
  test('TC-SIT-004 variant A: unsupported chainId fails at server creation', async () => {
    await expectStartupRefused({ network: 'nile', chainId: 3448148189, currency: NILE_USDT, recipient, amount: '1500000' },
      'step 1', /chain ?id|network|unsupported/i)
  })

  // Automates: TC-SIT-004
  test('TC-SIT-004 variant B: Nile chainId with a Shasta endpoint fails at server creation', async () => {
    // The mismatch can only be found by asking the node, so the SDK may refuse asynchronously; both count.
    await expectStartupRefused({ network: 'nile', fullHost: networks.shasta.fullHost, currency: NILE_USDT, recipient, amount: '1500000' },
      'step 2', /chain ?id|mismatch/i)
  })
})

describe('Unpaid request', () => {
  // Automates: TC-SIT-005
  test('TC-SIT-005 unpaid requests get fresh challenges; unknown paths get 404', async () => {
    server = await startServer({ network: 'nile', currency: NILE_USDT, recipient, amount: '1500000' })
    const first = await fetch(server.resourceUrl)
    expect(first.status).toBe(402)
    const a = onlyChallenge(first)
    for (const param of ['id', 'realm', 'request', 'expires']) expect(a.params[param], param).toBeTruthy()
    expect(a.params.method).toBe('tron')
    expect(a.params.intent).toBe('charge')

    const second = await fetch(server.resourceUrl)
    expect(second.status).toBe(402)
    expect(onlyChallenge(second).params.id).not.toBe(a.params.id)

    const missing = await fetch(`${server.url}/does-not-exist`)
    expect(missing.status).toBe(404)
    expect(missing.headers.get('www-authenticate') ?? '').not.toMatch(/Payment/)
    expect(server.handlerCalls()).toBe(0)
  })
})
