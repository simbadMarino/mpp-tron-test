// SIT: hash credentials, broadcast by the client and verified by the server (TC-SIT-019..021).
// Each case sets up its own preconditions: TC-SIT-020 first gets its own txID accepted once, then
// replays it on a restarted server that keeps the same store (a persistent store across a restart, SYS-710).
// See tests/TC-SIT-TRON-method.md.
import { afterEach, describe, expect, test } from 'vitest'
import { startServer, networkTransport, type ServerOptions, type TestServer } from '../../src/server.js'
import { createClientMethod, decodeCredential, getChallenge, getRawChallenge, rawCredential, sendCredential, sourceDid } from '../../src/client.js'
import { NILE_USDT } from '../../src/networks.js'
import { Store } from '../../src/sdk.js'
import { nile, sendTrc20 } from '../../src/wallets.js'
import { AMOUNT, NILE, accountState, requiresDistinct, TXID, balances, expectPaidFees, expectReceipt, expectRejected, nileReader, onChainTransaction, requires, tokenDelta } from '../../src/sit.js'

const needs = () => ({ PAYER_PRIVATE_KEY: nile.payer, RECIPIENT_ADDRESS: nile.recipient, RELAYER_PRIVATE_KEY: nile.relayer })
/** Server accepting hash credentials; the relayer is configured so its transaction list shows the server sends nothing. */
const hashServer = (store?: ServerOptions['store']) => startServer({ network: 'nile', currency: NILE_USDT, recipient: nile.recipient!, amount: AMOUNT,
  credentialTypes: ['hash'], hashPayer: nile.payer!.address, relayerPrivateKey: nile.relayer!.privateKey, ...(store ? { store } : {}) })

let servers: TestServer[] = []
afterEach(async () => { await Promise.all(servers.map(s => s.close())); servers = [] })
const track = (s: TestServer) => (servers.push(s), s)

describe('Hash credential', () => {
  // Automates: TC-SIT-019
  test('TC-SIT-019 hash credential settles with a valid txID', async ctx => {
    requires(ctx, needs())
    requiresDistinct(ctx, { payer: nile.payer!.address, recipient: nile.recipient })
    const payer = nile.payer!, recipient = nile.recipient!, relayer = nile.relayer!
    const server = track(await hashServer())
    const method = createClientMethod({ transport: networkTransport('nile', payer.privateKey), chainId: NILE, currency: NILE_USDT,
      recipients: [recipient], maxAtomicAmount: AMOUNT, credentialTypes: ['hash'] })
    const before = await balances({ payer: payer.address, recipient })
    const payerBefore = await accountState(payer.address)
    const relayerBefore = await nileReader.outgoingTransactionIds(relayer.address)

    // Steps 1-2.
    const { response: first, wire, challenge } = await getChallenge(server.resourceUrl, method)
    expect(first.status, 'step 2: status').toBe(402)
    expect.soft(wire!.params.intent, 'intent').toBe('charge')
    expect.soft(wire!.request.methodDetails.credentialTypes, 'credentialTypes').toContain('hash')
    expect.soft(wire!.request.methodDetails.splits, 'no splits').toBeUndefined()

    // Steps 3-4: the SDK client broadcasts the transfer, waits for SUCCESS, and sends the txID.
    const authorization = await method.createCredential({ challenge: challenge! })
    const { payload } = decodeCredential(authorization)
    expect.soft(payload.type, 'payload type').toBe('hash')
    expect.soft(payload.hash, 'hash: 64 lowercase hex characters, no 0x prefix').toMatch(TXID)
    const txId = String(payload.hash).replace(/^0x/, '').toLowerCase()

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
    expect.soft(await nileReader.outgoingTransactionIds(relayer.address), 'no new transaction from the server fee payer').toEqual(relayerBefore)
    expectPaidFees('payer', info, payerBefore, await accountState(payer.address))
    expect.soft(tokenDelta(before, await balances({ payer: payer.address, recipient })), 'USDT changes').toEqual({ payer: -BigInt(AMOUNT), recipient: BigInt(AMOUNT) })
    expect.soft(server.handlerCalls(), 'resource handler calls').toBe(1)
  })

  // Automates: TC-SIT-020
  test('TC-SIT-020 hash credential rejected when txID already consumed', async ctx => {
    requires(ctx, needs())
    requiresDistinct(ctx, { payer: nile.payer!.address, recipient: nile.recipient })
    const payer = nile.payer!, recipient = nile.recipient!, relayer = nile.relayer!
    const store = Store.memory()

    // Precondition: a txID (lowercase, no 0x) accepted once, as in TC-SIT-019, on a server with this store.
    const first = track(await hashServer(store))
    const { wire: acceptedWire, challenge: acceptedChallenge } = await getRawChallenge(first.resourceUrl)
    const txId = await sendTrc20(payer, NILE_USDT, recipient, AMOUNT)
    const accepted = await sendCredential(first.resourceUrl,
      rawCredential(acceptedChallenge!, { type: 'hash', hash: txId }, sourceDid(NILE, payer.address)))
    expect(accepted.status, 'precondition: the txID is accepted once (200)').toBe(200)
    expect(first.handlerCalls(), 'precondition: resource handler ran once').toBe(1)
    await first.close()
    servers = servers.filter(s => s !== first)

    // Restart: a new server instance with the same store. The consumed txID must still be known (SYS-710).
    const server = track(await hashServer(store))
    const before = await balances({ payer: payer.address, recipient })
    const relayerBefore = await nileReader.outgoingTransactionIds(relayer.address)

    // Steps 1-2.
    const { response: challengeResponse, wire, challenge } = await getRawChallenge(server.resourceUrl)
    expect(challengeResponse.status, 'step 2: status').toBe(402)
    expect.soft(wire!.params.id, 'step 2: new challenge id').not.toBe(acceptedWire!.params.id)
    // Step 3: the same txID, in the same form, for the new challenge.
    const response = await sendCredential(server.resourceUrl,
      rawCredential(challenge!, { type: 'hash', hash: txId }, sourceDid(NILE, payer.address)))

    await expectRejected(response, 'verification-failed', wire!.params.id!, /already (been )?(used|consumed)/i)
    expect.soft(server.chainWrites(), 'server broadcasts nothing').toEqual({ broadcast: 0, send: 0, signTransaction: 0 })
    expect.soft(await nileReader.outgoingTransactionIds(relayer.address), 'no new transaction from the server fee payer').toEqual(relayerBefore)
    expect.soft(tokenDelta(before, await balances({ payer: payer.address, recipient })), 'USDT unchanged').toEqual({ payer: 0n, recipient: 0n })
    expect.soft(server.handlerCalls(), 'resource handler calls unchanged (still 1 in total)').toBe(0)
  })

  // Automates: TC-SIT-021
  test('TC-SIT-021 hash credential with 0x-prefixed uppercase txID is normalized', async ctx => {
    requires(ctx, needs())
    requiresDistinct(ctx, { payer: nile.payer!.address, recipient: nile.recipient })
    const payer = nile.payer!, recipient = nile.recipient!
    const server = track(await hashServer())
    const before = await balances({ payer: payer.address, recipient })
    const { response: first, wire, challenge } = await getRawChallenge(server.resourceUrl)
    expect(first.status, 'step 2: status').toBe(402)
    expect.soft(wire!.params.intent, 'step 2: intent').toBe('charge')
    expect.soft(wire!.request.methodDetails.credentialTypes, 'step 2: credentialTypes').toContain('hash')
    expect.soft(wire!.request.methodDetails.splits, 'step 2: no splits').toBeUndefined()
    // Step 3: a new transfer by the client; step 4: its txID as 0x + uppercase.
    const txId = await sendTrc20(payer, NILE_USDT, recipient, AMOUNT)
    const response = await sendCredential(server.resourceUrl,
      rawCredential(challenge!, { type: 'hash', hash: `0x${txId.toUpperCase()}` }, sourceDid(NILE, payer.address)))

    expect(response.status, 'status').toBe(200)
    const { receipt } = expectReceipt(response, wire!.params.id!)
    expect.soft(receipt?.reference, 'receipt reference = txID normalized (lowercase, no 0x)').toBe(txId)
    expect.soft(tokenDelta(before, await balances({ payer: payer.address, recipient })), 'USDT changes').toEqual({ payer: -BigInt(AMOUNT), recipient: BigInt(AMOUNT) })
  })
})
