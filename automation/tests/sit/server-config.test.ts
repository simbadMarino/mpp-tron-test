// SIT: unpaid requests and currency configuration on Nile. No payment is made; the relayer wallet is
// used only to observe that the server sends nothing. See tests/TC-SIT-TRON-method.md.
import { afterEach, describe, expect, test } from 'vitest'
import { createPayment, startServer, type TestServer } from '../../src/server.js'
import { NILE_USDT } from '../../src/networks.js'
import { onlyChallenge } from '../../src/wire.js'
import { recipient as simRecipient } from '../../src/sim.js'
import { toBase58Address } from '../../src/sdk.js'
import { freshAccount, nile, waitBlocks } from '../../src/wallets.js'
import { AMOUNT, nileReader } from '../../src/sit.js'

const recipient = nile.recipient || toBase58Address(simRecipient)

let server: TestServer | undefined
afterEach(async () => { await server?.close(); server = undefined })

describe('Unpaid request', () => {
  // Automates: TC-SIT-006
  test('TC-SIT-006 unpaid request has no side effects', async () => {
    // The relayer is the server fee payer; without it the server holds no key and cannot send anything.
    const relayer = nile.relayer
    server = await startServer({ network: 'nile', currency: NILE_USDT, recipient, amount: AMOUNT,
      ...(relayer ? { relayerPrivateKey: relayer.privateKey } : {}) })
    const before = relayer ? await nileReader.outgoingTransactionIds(relayer.address) : []

    const response = await fetch(server.resourceUrl)
    const body = await response.text()
    await waitBlocks(2)

    expect.soft(response.status, 'status').toBe(402)
    expect.soft(body, '402 body has no resource content').not.toContain('paid resource')
    expect.soft(server.handlerCalls(), 'resource handler calls').toBe(0)
    expect.soft(server.chainWrites(), 'server sign/send/broadcast calls').toEqual({ broadcast: 0, send: 0, signTransaction: 0 })
    if (relayer) expect.soft(await nileReader.outgoingTransactionIds(relayer.address), 'server fee payer transactions on Nile').toEqual(before)
  })
})

describe('Supported currency', () => {
  // Automates: TC-SIT-009
  test('TC-SIT-009 only TRC-20 tokens as supported currency', async () => {
    // Steps 1-2: TRC-20 USDT initializes and is offered.
    server = await startServer({ network: 'nile', currency: NILE_USDT, recipient, amount: AMOUNT })
    const response = await fetch(server.resourceUrl)
    expect.soft(response.status, 'step 2: status').toBe(402)
    if (response.status === 402) expect.soft(onlyChallenge(response).request.currency, 'step 2: challenge currency').toBe(NILE_USDT)
    await server.close(); server = undefined

    // Steps 3-6: TRX and a TRC-10 id are not Base58Check addresses.
    expect.soft(() => createPayment({ network: 'nile', currency: 'TRX', recipient, amount: AMOUNT }), 'step 4: currency TRX').toThrow()
    expect.soft(() => createPayment({ network: 'nile', currency: '1005416', recipient, amount: AMOUNT }), 'step 6: currency TRC-10 1005416').toThrow()

    // Steps 7-8: a valid address with no contract deployed. The on-chain check must reject it at initialization.
    const noContract = freshAccount().address
    expect.soft(await nileReader.isActivated(noContract), 'precondition: address has no account (so no contract)').toBe(false)
    expect.soft(() => createPayment({ network: 'nile', currency: noContract, recipient, amount: AMOUNT }), 'step 8: currency without contract').toThrow()
  })
})
