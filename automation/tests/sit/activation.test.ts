// SIT: unactivated payer accounts (TC-SIT-016..018). An unactivated payer is a fresh key that receives
// 1.5 USDT from the payer wallet and no TRX (a TRC-20 transfer does not activate an address). Those
// 1.5 test USDT stay on the fresh address. See tests/TC-SIT-TRON-method.md.
import { afterEach, describe, expect, test } from 'vitest'
import { createPayment, networkTransport, startServer, type TestServer } from '../../src/server.js'
import { createClientMethod, getChallenge, getRawChallenge, sendCredential } from '../../src/client.js'
import { NILE_USDT } from '../../src/networks.js'
import { freshAccount, nile, sendTrc20, type Wallet } from '../../src/wallets.js'
import { AMOUNT, NILE, balances, expectRejected, nileReader, requires, sponsorshipConfig, tokenDelta } from '../../src/sit.js'

let server: TestServer | undefined
afterEach(async () => { await server?.close(); server = undefined })

/** A never-activated address holding 1.5 USDT and 0 TRX. */
async function unactivatedPayer(): Promise<Wallet> {
  const fresh = freshAccount()
  await sendTrc20(nile.payer!, NILE_USDT, fresh.address, AMOUNT)
  expect(await nileReader.isActivated(fresh.address), 'precondition: payer address is not activated').toBe(false)
  return fresh
}

/** Challenge of a server configured with resource sponsorship (and optionally activation). */
async function sponsoredChallenge(activation: boolean) {
  const recipient = nile.recipient ?? freshAccount().address
  server = await startServer({ network: 'nile', currency: NILE_USDT, recipient, amount: AMOUNT, credentialTypes: ['transaction'],
    ...(nile.relayer ? { relayerPrivateKey: nile.relayer.privateKey } : {}),
    extra: sponsorshipConfig(nile.relayer?.address ?? recipient, activation) })
  const { response, wire } = await getRawChallenge(server.resourceUrl)
  expect(response.status, 'step 2: status').toBe(402)
  return wire!
}

describe('Unactivated payer', () => {
  // Automates: TC-SIT-016
  test('TC-SIT-016 variant A: unactivated payer is rejected (no sponsorship, activation disabled)', async ctx => {
    requires(ctx, { PAYER_PRIVATE_KEY: nile.payer, RECIPIENT_ADDRESS: nile.recipient })
    const payer = await unactivatedPayer()
    server = await startServer({ network: 'nile', currency: NILE_USDT, recipient: nile.recipient!, amount: AMOUNT, credentialTypes: ['transaction'],
      ...(nile.relayer ? { relayerPrivateKey: nile.relayer.privateKey } : {}) })
    const method = createClientMethod({ transport: networkTransport('nile', payer.privateKey), chainId: NILE, currency: NILE_USDT,
      recipients: [nile.recipient!], maxAtomicAmount: AMOUNT, credentialTypes: ['transaction'] })
    const before = await balances({ payer: payer.address })
    const relayerBefore = nile.relayer ? await nileReader.outgoingTransactionIds(nile.relayer.address) : []

    const { response: first, wire, challenge } = await getChallenge(server.resourceUrl, method)
    expect(first.status, 'step 2: status').toBe(402)
    expect.soft(wire!.request.methodDetails.resourceSponsor ?? false, 'step 2: resourceSponsor absent or false').toBe(false)
    const response = await sendCredential(server.resourceUrl, await method.createCredential({ challenge: challenge! }))

    await expectRejected(response, 'verification-failed', wire!.params.id!, /not activated/i)
    expect.soft(server.chainWrites(), 'nothing broadcast or sent by the server').toEqual({ broadcast: 0, send: 0, signTransaction: 0 })
    expect.soft(await nileReader.isActivated(payer.address), 'payer still not activated').toBe(false)
    expect.soft(tokenDelta(before, await balances({ payer: payer.address })), 'payer USDT unchanged').toEqual({ payer: 0n })
    if (nile.relayer) expect.soft(await nileReader.outgoingTransactionIds(nile.relayer.address), 'server fee payer sends nothing').toEqual(relayerBefore)
  })

  // Automates: TC-SIT-016
  test('TC-SIT-016 variant B: unactivated payer is rejected (sponsorship configured, activation disabled)', async () => {
    const wire = await sponsoredChallenge(false)
    expect(wire.request.methodDetails.resourceSponsor, 'step 2: methodDetails.resourceSponsor = true (SDK must support resource sponsorship)').toBe(true)
    expect.fail('TC-SIT-016 variant B step 3 is not automated yet: automate it once the SDK exposes resource sponsorship')
  })

  // Automates: TC-SIT-017
  test('TC-SIT-017 server activates and sponsors an unactivated payer', async () => {
    const wire = await sponsoredChallenge(true)
    expect(wire.request.methodDetails.resourceSponsor, 'step 2: methodDetails.resourceSponsor = true (SDK must support resource sponsorship)').toBe(true)
    expect.fail('TC-SIT-017 steps 3-6 are not automated yet: automate them once the SDK exposes account activation')
  })

  // Automates: TC-SIT-018
  test('TC-SIT-018 variant A: activation without sponsorship is a configuration error', () => {
    const recipient = nile.recipient ?? freshAccount().address
    const { resourceSponsor: _omitted, ...activationOnly } = sponsorshipConfig(recipient, true)
    expect(() => createPayment({ network: 'nile', currency: NILE_USDT, recipient, amount: AMOUNT, credentialTypes: ['transaction'], extra: activationOnly }),
      'step 1: server creation fails (activation enabled without sponsorship)').toThrow()
  })

  // Automates: TC-SIT-018
  test('TC-SIT-018 variant B: no activation when the sponsorship pool cannot cover a settlement', async () => {
    // Precondition: the SDK supports sponsorship at all, otherwise "resourceSponsor not offered" proves nothing.
    const wire = await sponsoredChallenge(true)
    expect(wire.request.methodDetails.resourceSponsor, 'precondition: SDK supports resource sponsorship (as in TC-SIT-015 step 2)').toBe(true)
    expect.fail('TC-SIT-018 variant B is not automated yet: it needs a delegating account with too little Energy, via the SDK sponsorship API')
  })
})
