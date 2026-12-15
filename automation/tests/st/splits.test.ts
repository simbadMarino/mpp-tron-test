// ST: splits rules on server and client (SYS-210, SYS-211, SYS-203). No network, no funds.
// Manual test cases: ../../../tests/TC-ST-TRON-method.md (TC-ST-016, TC-ST-017)
import { afterEach, describe, expect, test } from 'vitest'
import { Challenge } from 'mppx'
import { startServer, TEST_SECRET, type TestServer } from '../../src/server.js'
import { createClientMethod, decodeCredential, serverSignedChallenge } from '../../src/client.js'
import { chainId, permit2Simulation, recipient, testAddress, token } from '../../src/sim.js'
import { paymentChallenges, type WireChallenge } from '../../src/wire.js'
import { PERMIT2 } from '../../src/networks.js'
import { toBase58Address } from '../../src/sdk.js'

type Split = { recipient: string; amount: string; memo?: string }

const servers: TestServer[] = []
afterEach(async () => { await Promise.all(servers.splice(0).map(s => s.close())) })

const AMOUNT = '1000000'
/** Ten distinct split recipients (test addresses, never funded), in Base58Check as on the wire. */
const SPLIT_RECIPIENTS = ['6', '7', '8', '9', 'a', 'b', 'c', 'd', 'e', '2'].map(d => toBase58Address(testAddress(d)))
/** Primary recipient and currency as they appear on the wire. */
const RECIPIENT = toBase58Address(recipient)
const CURRENCY = toBase58Address(token)
const B = SPLIT_RECIPIENTS[0]!
/** A Base58Check address with its last character changed, so the checksum no longer matches (SYS-203). */
const BAD_CHECKSUM = B.slice(0, -1) + (B.endsWith('A') ? 'B' : 'A')

/**
 * Configure a permit2 route with the given splits and request it without credentials. Returns the response,
 * or undefined when the SDK refuses the configuration (also "no challenge issued").
 */
async function issue(sim: ReturnType<typeof permit2Simulation>, splits: Split[]) {
  let server: TestServer
  try {
    server = await startServer({ transport: sim.server, currency: token, recipient, amount: AMOUNT, credentialTypes: ['permit2'],
      permit2: { spender: sim.spender },
      route: { methodDetails: { chainId, credentialTypes: ['permit2'], permit2Address: PERMIT2.nile, spender: sim.spender, splits } } })
  } catch { return undefined }
  servers.push(server)
  return fetch(server.resourceUrl)
}

const clientFor = (sim: ReturnType<typeof permit2Simulation>) => createClientMethod({ transport: sim.client, chainId, currency: token,
  recipients: [recipient, ...SPLIT_RECIPIENTS], maxAtomicAmount: AMOUNT, credentialTypes: ['permit2'], permit2: { spender: sim.spender } })

/** A valid issued split challenge, used as the template for hand-built challenges. */
async function template(sim: ReturnType<typeof permit2Simulation>) {
  const response = await issue(sim, [{ recipient: B, amount: '999999' }])
  const [issued] = paymentChallenges(response!)
  return issued!
}

/** Ask the SDK client for a credential on a hand-built challenge with these splits. */
async function attempt(sim: ReturnType<typeof permit2Simulation>, issued: WireChallenge, splits: Split[]) {
  const before = { ...sim.counters }
  const request = { ...issued.request, methodDetails: { ...issued.request.methodDetails, splits } }
  let error: unknown
  try { await clientFor(sim).createCredential({ challenge: serverSignedChallenge(issued, request, TEST_SECRET) }) } catch (e) { error = e }
  return { refused: error !== undefined, signatures: sim.counters.signatures - before.signatures, broadcasts: sim.counters.broadcasts - before.broadcasts }
}

function expectNoChallenge(response: Response | undefined, label: string) {
  expect.soft(response?.status, `${label}: no 402`).not.toBe(402)
  expect.soft(response ? paymentChallenges(response).length : 0, `${label}: no Payment challenge`).toBe(0)
}

function expectRefused(result: Awaited<ReturnType<typeof attempt>>, step: string) {
  expect.soft(result.refused, `${step}: client refuses the challenge`).toBe(true)
  expect.soft(result.signatures, `${step}: nothing signed`).toBe(0)
  expect.soft(result.broadcasts, `${step}: nothing broadcast`).toBe(0)
}

describe('Splits total strictly below the amount (ST)', () => {
  const totals: Array<[string, string, string]> = [['A', 'C', '1000000'], ['B', 'D', '1000001']]
  for (const [serverVariant, clientVariant, amount] of totals) {
    const label = amount === AMOUNT ? 'equal to the amount' : 'above the amount'
    // Automates: TC-ST-016
    test(`TC-ST-016 variant ${serverVariant} server issues no challenge when splits total ${label}`, async () => {
      expectNoChallenge(await issue(permit2Simulation(), [{ recipient: B, amount }]), 'step 1')
    })
    // Automates: TC-ST-016
    test(`TC-ST-016 variant ${clientVariant} client refuses a challenge whose splits total ${label}`, async () => {
      const sim = permit2Simulation()
      expectRefused(await attempt(sim, await template(sim), [{ recipient: B, amount }]), 'step 2')
    })
  }

  // Automates: TC-ST-016
  test('TC-ST-016 variant E splits total one below the amount is issued and paid (control)', async () => {
    const sim = permit2Simulation()
    const response = await issue(sim, [{ recipient: B, amount: '999999' }])
    expect(response?.status, 'step 1: 402').toBe(402)
    const [issued] = paymentChallenges(response!)
    expect.soft(issued!.request.methodDetails.splits, 'step 1: configured split').toEqual([{ recipient: B, amount: '999999' }])
    const method = clientFor(sim)
    const payload = decodeCredential(await method.createCredential({ challenge: Challenge.fromResponse(response!, { methods: [method] }) })).payload
    expect.soft(payload.type, 'step 2: permit2 credential').toBe('permit2')
    expect.soft(payload.transferDetails, 'step 2: primary gets the remainder, B gets the split')
      .toEqual([{ to: RECIPIENT, requestedAmount: '1' }, { to: B, requestedAmount: '999999' }])
  })
})

describe('Splits array, entries and memo (ST)', () => {
  const invalid: Array<[string, string, Split[]]> = [
    ['A', 'an empty splits array', []],
    ['B', 'a split recipient with a bad Base58Check checksum', [{ recipient: BAD_CHECKSUM, amount: '1' }]],
    ['C', 'a split amount "1.5"', [{ recipient: B, amount: '1.5' }]],
    ['D', 'a memo of 257 characters', [{ recipient: B, amount: '1', memo: 'm'.repeat(257) }]],
  ]
  for (const [variant, label, splits] of invalid) {
    // Automates: TC-ST-017
    test(`TC-ST-017 variant ${variant} server issues no challenge for ${label}`, async () => {
      expectNoChallenge(await issue(permit2Simulation(), splits), 'step 1')
    })
    // Automates: TC-ST-017
    test(`TC-ST-017 variant ${variant} client refuses a challenge with ${label}`, async () => {
      const sim = permit2Simulation()
      expectRefused(await attempt(sim, await template(sim), splits), 'step 2')
    })
  }

  // Automates: TC-ST-017
  test('TC-ST-017 variant E server issues no challenge for 11 splits (SHOULD)', async () => {
    const eleven = [...SPLIT_RECIPIENTS, B].map(r => ({ recipient: r, amount: '1' }))
    expectNoChallenge(await issue(permit2Simulation(), eleven), 'step 1')
  })

  // Automates: TC-ST-017
  test('TC-ST-017 variant F 10 splits with a 256-character memo are issued and paid in the request currency (control)', async () => {
    const sim = permit2Simulation()
    const ten: Split[] = SPLIT_RECIPIENTS.map((r, i) => ({ recipient: r, amount: '1', ...(i === 0 ? { memo: 'm'.repeat(256) } : {}) }))
    const response = await issue(sim, ten)
    expect(response?.status, 'step 1: 402').toBe(402)
    const [issued] = paymentChallenges(response!)
    expect.soft(issued!.request.methodDetails.splits, 'step 1: splits and memo unchanged').toEqual(ten)
    const method = clientFor(sim)
    const payload = decodeCredential(await method.createCredential({ challenge: Challenge.fromResponse(response!, { methods: [method] }) })).payload
    expect.soft(payload.transferDetails.length, 'step 3: 11 transfers (primary plus 10 splits)').toBe(11)
    expect.soft(payload.permit.permitted.map((p: { token: string }) => p.token), 'step 3: every permitted token is the request currency')
      .toEqual(Array(11).fill(CURRENCY))
  })
})
