// SIT: permit2 is refused when the account no longer authorizes the signing key, or balance or allowance
// is short (TC-SIT-024, SYS-404). Uses the Nile accounts Z, W, V, M, F1 and F2 from scripts/nile_setup.py
// (run `apply` before each run: variant B spends 1.5 test USDT and W's allowance). The permits are signed
// by the test harness, because the SDK client refuses to sign without balance and allowance (SYS-322).
// See tests/TC-SIT-TRON-method.md.
import { afterEach, describe, expect, test } from 'vitest'
import { startServer, type TestServer } from '../../src/server.js'
import { getRawChallenge, rawCredential, sendCredential, sourceDid } from '../../src/client.js'
import { NILE_USDT, PERMIT2 } from '../../src/networks.js'
import { nile } from '../../src/wallets.js'
import { key, requiresNileAccounts, type NileAccount } from '../../src/nile-accounts.js'
import { permit2Payload } from '../../src/permit2-sign.js'
import { AMOUNT, NILE, balances, expectReceipt, expectRejected, nileReader, requires, requiresDistinct, tokenDelta } from '../../src/sit.js'

let server: TestServer | undefined
afterEach(async () => { await server?.close(); server = undefined })

/** [variant, label, account, signing key label, expected: 'accepted' or the problem detail pattern] */
const variants: Array<[string, string, string, string, 'accepted' | RegExp]> = [
  ['A', 'account Z, permit signed by its removed original key Ko', 'Z', 'Ko', /permission/i],
  ['B', 'account W, permit signed by Kw (active permission with TriggerSmartContract) (control)', 'W', 'Kw', 'accepted'],
  ['C', 'account F1, balance 1.0 below the 1.5 total', 'F1', 'K', /balance/i],
  ['D', 'account F2, allowance 1.0 below the 1.5 total', 'F2', 'K', /approval|allowance/i],
  ['E', 'account V, permit signed by Kv (active permission without TriggerSmartContract)', 'V', 'Kv', /permission/i],
  ['F', 'account M, permit signed by K1 (weight 1 below threshold 2)', 'M', 'K1', /permission/i],
]

describe('Permit2 is refused unless the account authorizes the key and covers the total', () => {
  for (const [variant, label, name, signer, expected] of variants) {
    // Automates: TC-SIT-024
    test(`TC-SIT-024 variant ${variant}: ${label}`, async ctx => {
      requires(ctx, { RECIPIENT_ADDRESS: nile.recipient, RELAYER_PRIVATE_KEY: nile.relayer })
      requiresDistinct(ctx, { recipient: nile.recipient, relayer: nile.relayer?.address })
      const account: NileAccount = requiresNileAccounts(ctx, [name])[name]!
      if (expected === 'accepted') {
        const [usdt, allowance] = await Promise.all([nileReader.trc20Balance(NILE_USDT, account.address), nileReader.allowance(NILE_USDT, account.address, PERMIT2.nile)])
        if (usdt < BigInt(AMOUNT) || allowance < BigInt(AMOUNT)) ctx.skip(`precondition: account ${name} needs 1.5 USDT and allowance: run scripts/nile_setup.py apply`)
      }
      server = await startServer({ network: 'nile', currency: NILE_USDT, recipient: nile.recipient!, amount: AMOUNT, credentialTypes: ['permit2'],
        permit2: { spender: nile.relayer!.address }, relayerPrivateKey: nile.relayer!.privateKey })
      const before = await balances({ account: account.address, recipient: nile.recipient! })
      const allowanceBefore = await nileReader.allowance(NILE_USDT, account.address, PERMIT2.nile)

      const { response: first, wire, challenge } = await getRawChallenge(server.resourceUrl)
      expect(first.status, 'step 2: status').toBe(402)
      const payload = await permit2Payload(challenge as any, key(account, signer))
      const response = await sendCredential(server.resourceUrl, rawCredential(challenge!, payload, sourceDid(NILE, account.address)))

      if (expected === 'accepted') {
        expectReceipt(response, wire!.params.id!)
        expect.soft(response.status, 'step 3: 200').toBe(200)
        expect.soft(tokenDelta(before, await balances({ account: account.address, recipient: nile.recipient! })), 'account -1.5 USDT, recipient +1.5 USDT')
          .toEqual({ account: -BigInt(AMOUNT), recipient: BigInt(AMOUNT) })
      } else {
        await expectRejected(response, 'verification-failed', wire!.params.id!, expected)
        expect.soft(server.chainWrites(), 'nothing submitted').toEqual({ broadcast: 0, send: 0, signTransaction: 0 })
        expect.soft(tokenDelta(before, await balances({ account: account.address, recipient: nile.recipient! })), 'account and recipient USDT unchanged')
          .toEqual({ account: 0n, recipient: 0n })
        expect.soft(await nileReader.allowance(NILE_USDT, account.address, PERMIT2.nile), 'allowance unchanged').toBe(allowanceBefore)
      }
    })
  }
})
