// SIT: hash credentials, broadcast by the client and verified by the server (TC-SIT-019..021).
// TC-SIT-020 reuses the server and the txID of TC-SIT-019, so the two run in order on one server.
// See tests/TC-SIT-TRON-method.md.
import { afterAll, describe, expect, test } from 'vitest'
import { startServer, networkTransport, type TestServer } from '../../src/server.js'
import { createClientMethod, decodeCredential, getChallenge, getRawChallenge, rawCredential, sendCredential, sourceDid } from '../../src/client.js'
import { NILE_USDT } from '../../src/networks.js'
import { nile, sendTrc20 } from '../../src/wallets.js'
import { AMOUNT, NILE, requiresDistinct, TXID, balances, expectReceipt, expectRejected, nileReader, onChainTransaction, requires, tokenDelta } from '../../src/sit.js'

const needs = () => ({ PAYER_PRIVATE_KEY: nile.payer, RECIPIENT_ADDRESS: nile.recipient })
const hashServer = () => startServer({ network: 'nile', currency: NILE_USDT, recipient: nile.recipient!, amount: AMOUNT,
  credentialTypes: ['hash'], hashPayer: nile.payer!.address })

/** State TC-SIT-020 takes over from TC-SIT-019. */
const shared: { server?: TestServer; txId?: string; challengeId?: string } = {}
afterAll(async () => { await shared.server?.close() })

describe('Hash credential', () => {
  // Automates: TC-SIT-019
  test('TC-SIT-019 hash credential settles with a valid txID', async ctx => {
    requires(ctx, needs())
    requiresDistinct(ctx, { payer: nile.payer!.address, recipient: nile.recipient })
    const payer = nile.payer!, recipient = nile.recipient!
    const server = shared.server = await hashServer()
    const method = createClientMethod({ transport: networkTransport('nile', payer.privateKey), chainId: NILE, currency: NILE_USDT,
      recipients: [recipient], maxAtomicAmount: AMOUNT, credentialTypes: ['hash'] })
    const before = await balances({ payer: payer.address, recipient })

    // Steps 1-2.
    const { response: first, wire, challenge } = await getChallenge(server.resourceUrl, method)
    expect(first.status, 'step 2: status').toBe(402)
    expect.soft(wire!.request.methodDetails.credentialTypes, 'credentialTypes').toContain('hash')
    expect.soft(wire!.request.methodDetails.splits, 'no splits').toBeUndefined()

    // Steps 3-4: the SDK client broadcasts the transfer, waits for SUCCESS, and sends the txID.
    const authorization = await method.createCredential({ challenge: challenge! })
    const { payload } = decodeCredential(authorization)
    expect.soft(payload.type, 'payload type').toBe('hash')
    expect.soft(payload.hash, 'hash: 64 lowercase hex characters, no 0x prefix').toMatch(TXID)
    const txId = String(payload.hash).replace(/^0x/, '').toLowerCase()
    shared.txId = txId
    shared.challengeId = wire!.params.id

    // Steps 5-6.
    const response = await sendCredential(server.resourceUrl, authorization)
    expect(response.status, 'step 6: status').toBe(200)
    const { txId: reference } = expectReceipt(response, wire!.params.id!)
    expect.soft(reference, 'receipt reference = the txID').toBe(txId)
    const info = await nileReader.transactionInfo(txId)
    expect.soft(info?.status, 'transaction included with SUCCESS when the receipt was returned').toBe('success')
    expect.soft(await nileReader.transfers(txId), 'Transfer from the currency contract to the recipient, 1500000').toEqual([
      { token: NILE_USDT, from: payer.address, to: recipient, value: BigInt(AMOUNT) }])
    expect.soft((await onChainTransaction(txId)).owner, 'client transaction (owner = payer)').toBe(payer.address)
    expect.soft(server.chainWrites(), 'server broadcasts nothing').toEqual({ broadcast: 0, send: 0, signTransaction: 0 })
    const fees = (info?.energyUsage ?? 0n) + (info?.netUsage ?? 0n) + (info?.fee ?? 0n)
    expect.soft(fees > 0n, 'payer paid the fees (energy_usage, net_usage, fee)').toBe(true)
    expect.soft(tokenDelta(before, await balances({ payer: payer.address, recipient })), 'USDT changes').toEqual({ payer: -BigInt(AMOUNT), recipient: BigInt(AMOUNT) })
    expect.soft(server.handlerCalls(), 'resource handler calls').toBe(1)
  })

  // Automates: TC-SIT-020
  test('TC-SIT-020 hash credential rejected when txID already consumed', async ctx => {
    requires(ctx, needs())
    requiresDistinct(ctx, { payer: nile.payer!.address, recipient: nile.recipient })
    if (!shared.server || !shared.txId) ctx.skip('precondition: TC-SIT-019 must settle first in this run (its txID is reused)')
    const server = shared.server!
    const before = await balances({ payer: nile.payer!.address, recipient: nile.recipient! })
    const handlerBefore = server.handlerCalls()

    const { response: first, wire, challenge } = await getRawChallenge(server.resourceUrl)
    expect(first.status, 'step 2: status').toBe(402)
    expect.soft(wire!.params.id, 'step 2: new challenge id').not.toBe(shared.challengeId)
    const response = await sendCredential(server.resourceUrl,
      rawCredential(challenge!, { type: 'hash', hash: shared.txId! }, sourceDid(NILE, nile.payer!.address)))

    await expectRejected(response, 'verification-failed', wire!.params.id!, /already (been )?(used|consumed)/i)
    expect.soft(server.chainWrites(), 'server broadcasts nothing').toEqual({ broadcast: 0, send: 0, signTransaction: 0 })
    expect.soft(tokenDelta(before, await balances({ payer: nile.payer!.address, recipient: nile.recipient! })), 'USDT unchanged').toEqual({ payer: 0n, recipient: 0n })
    expect.soft(server.handlerCalls(), 'resource handler calls unchanged').toBe(handlerBefore)
  })

  // Automates: TC-SIT-021
  test('TC-SIT-021 hash credential with 0x-prefixed uppercase txID is normalized', async ctx => {
    requires(ctx, needs())
    requiresDistinct(ctx, { payer: nile.payer!.address, recipient: nile.recipient })
    const payer = nile.payer!, recipient = nile.recipient!
    const server = await hashServer()
    try {
      const before = await balances({ payer: payer.address, recipient })
      const { response: first, wire, challenge } = await getRawChallenge(server.resourceUrl)
      expect(first.status, 'step 2: status').toBe(402)
      // Step 3: a new transfer by the client; step 4: its txID as 0x + uppercase.
      const txId = await sendTrc20(payer, NILE_USDT, recipient, AMOUNT)
      const response = await sendCredential(server.resourceUrl,
        rawCredential(challenge!, { type: 'hash', hash: `0x${txId.toUpperCase()}` }, sourceDid(NILE, payer.address)))

      expect(response.status, 'status').toBe(200)
      const { receipt } = expectReceipt(response, wire!.params.id!)
      expect.soft(receipt?.reference, 'receipt reference = txID normalized (lowercase, no 0x)').toBe(txId)
      expect.soft(tokenDelta(before, await balances({ payer: payer.address, recipient })), 'USDT changes').toEqual({ payer: -BigInt(AMOUNT), recipient: BigInt(AMOUNT) })
    } finally { await server.close() }
  })
})
