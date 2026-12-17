// SIT: permit2 credentials settled by the server (TC-SIT-007, 008). The flow and its checks are in
// src/permit2-flow.ts, shared with TC-SIT-013. See tests/TC-SIT-TRON-method.md.
import { afterEach, describe, test } from 'vitest'
import type { TestServer } from '../../src/server.js'
import { MAINNET_USDT, NILE_USDT } from '../../src/networks.js'
import { permit2Flow } from '../../src/permit2-flow.js'
import { mainnet, nile } from '../../src/wallets.js'
import { AMOUNT, requires } from '../../src/sit.js'

let server: TestServer | undefined
afterEach(async () => { await server?.close(); server = undefined })
const track = (s: TestServer) => (server = s)

describe('Permit2 request flow', () => {
  // Automates: TC-SIT-007
  test('TC-SIT-007 request flow completes (Nile permit2 approved)', async ctx => {
    requires(ctx, { PAYER_PRIVATE_KEY: nile.payer, RELAYER_PRIVATE_KEY: nile.relayer, RECIPIENT_ADDRESS: nile.recipient })
    await permit2Flow(ctx, { network: 'nile', payer: nile.payer!, relayer: nile.relayer!, recipient: nile.recipient!, currency: NILE_USDT, amount: AMOUNT,
      checks: { domainSeparator: true, alteredData: true } }, track)
  })

  // Automates: TC-SIT-008
  test('TC-SIT-008 request flow completes (Mainnet permit2 approved)', async ctx => {
    requires(ctx, { 'ALLOW_MAINNET_SPEND=1': mainnet, MAINNET_PAYER_PRIVATE_KEY: mainnet?.payer,
      MAINNET_RELAYER_PRIVATE_KEY: mainnet?.relayer, MAINNET_RECIPIENT_ADDRESS: mainnet?.recipient })
    await permit2Flow(ctx, { network: 'mainnet', payer: mainnet!.payer!, relayer: mainnet!.relayer!, recipient: mainnet!.recipient!, currency: MAINNET_USDT, amount: '10000',
      checks: { domainSeparator: true } }, track)
  })
})
