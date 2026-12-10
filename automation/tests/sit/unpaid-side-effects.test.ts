// SIT: an unpaid request has no side effects (TC-SIT-006). No payment is made; the relayer wallet is
// used only to observe that the server sends nothing. See tests/TC-SIT-TRON-method.md.
import { afterEach, describe, expect, test } from 'vitest'
import { startServer, type TestServer } from '../../src/server.js'
import { NILE_USDT } from '../../src/networks.js'
import { recipient as simRecipient } from '../../src/sim.js'
import { toBase58Address } from '../../src/sdk.js'
import { nile, waitBlocks } from '../../src/wallets.js'
import { AMOUNT, nileReader, requires } from '../../src/sit.js'

const recipient = nile.recipient || toBase58Address(simRecipient)

let server: TestServer | undefined
afterEach(async () => { await server?.close(); server = undefined })

describe('Unpaid request', () => {
  // Automates: TC-SIT-006
  test('TC-SIT-006 unpaid request has no side effects', async ctx => {
    // Precondition: the server fee payer is known, so its transaction list can be compared.
    requires(ctx, { RELAYER_PRIVATE_KEY: nile.relayer })
    const relayer = nile.relayer!
    server = await startServer({ network: 'nile', currency: NILE_USDT, recipient, amount: AMOUNT, relayerPrivateKey: relayer.privateKey })
    const before = await nileReader.outgoingTransactionIds(relayer.address)

    const response = await fetch(server.resourceUrl)
    const body = await response.text()
    await waitBlocks(2)

    expect.soft(response.status, 'status').toBe(402)
    expect.soft(body, '402 body has no resource content').not.toContain('paid resource')
    expect.soft(server.handlerCalls(), 'resource handler calls').toBe(0)
    expect.soft(server.chainWrites(), 'server sign/send/broadcast calls').toEqual({ broadcast: 0, send: 0, signTransaction: 0 })
    expect.soft(await nileReader.outgoingTransactionIds(relayer.address), 'server fee payer transactions on Nile').toEqual(before)
  })
})
