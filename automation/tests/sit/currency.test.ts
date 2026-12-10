// SIT: currency configuration on Nile (TC-SIT-009). No payment is made. See tests/TC-SIT-TRON-method.md.
import { afterEach, describe, expect, test } from 'vitest'
import { startServer, type TestServer } from '../../src/server.js'
import { NILE_USDT } from '../../src/networks.js'
import { onlyChallenge } from '../../src/wire.js'
import { recipient as simRecipient } from '../../src/sim.js'
import { toBase58Address } from '../../src/sdk.js'
import { nile } from '../../src/wallets.js'
import { AMOUNT, expectStartupRefused, nileReader, requires } from '../../src/sit.js'

const recipient = nile.recipient || toBase58Address(simRecipient)

let server: TestServer | undefined
afterEach(async () => { await server?.close(); server = undefined })

describe('Supported currency', () => {
  // Automates: TC-SIT-009
  test('TC-SIT-009 only TRC-20 tokens as supported currency', async ctx => {
    // Precondition: an ordinary activated account with no contract; the payer account is one.
    requires(ctx, { PAYER_PRIVATE_KEY: nile.payer })

    // Steps 1-2: TRC-20 USDT initializes and is offered.
    server = await startServer({ network: 'nile', currency: NILE_USDT, recipient, amount: AMOUNT })
    const response = await fetch(server.resourceUrl)
    expect.soft(response.status, 'step 2: status').toBe(402)
    if (response.status === 402) expect.soft(onlyChallenge(response).request.currency, 'step 2: challenge currency').toBe(NILE_USDT)
    await server.close(); server = undefined

    // Steps 3-6: TRX and a TRC-10 id are not Base58Check addresses.
    await expectStartupRefused({ network: 'nile', currency: 'TRX', recipient, amount: AMOUNT }, 'step 4: currency TRX', /currency|address|base58/i)
    await expectStartupRefused({ network: 'nile', currency: '1005416', recipient, amount: AMOUNT }, 'step 6: currency TRC-10 1005416', /currency|address|base58/i)

    // Steps 7-8: a valid, activated address with no contract deployed. The on-chain check must reject it at initialization.
    const noContract = nile.payer!.address
    expect(await nileReader.isActivated(noContract), 'precondition: ordinary account is activated').toBe(true)
    expect(await nileReader.hasContract(noContract), 'precondition: no contract deployed at the address').toBe(false)
    await expectStartupRefused({ network: 'nile', currency: noContract, recipient, amount: AMOUNT }, 'step 8: currency without contract', /contract/i)
  })
})
