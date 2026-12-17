// SIT: transaction signatures must satisfy the account permission read from the network (TC-SIT-023, SYS-402).
// Uses the Nile accounts M, Z and Y from scripts/nile_setup.py (run `apply` before each run: control
// variants spend 1.5 test USDT and some TRX). Credentials are built and signed by the test harness.
// See tests/TC-SIT-TRON-method.md.
import { afterEach, describe, expect, test } from 'vitest'
import { TronWeb } from 'tronweb'
import { startServer, type TestServer } from '../../src/server.js'
import { getRawChallenge, rawCredential, sendCredential, sourceDid } from '../../src/client.js'
import { NILE_USDT, env, networks } from '../../src/networks.js'
import { nile } from '../../src/wallets.js'
import { key, requiresNileAccounts, type NileAccount } from '../../src/nile-accounts.js'
import { signTransaction, type TxJson } from '../../src/tx.js'
import { AMOUNT, NILE, balances, expectReceipt, expectRejected, requires, sponsorshipConfig, tokenDelta } from '../../src/sit.js'

let server: TestServer | undefined
afterEach(async () => { await server?.close(); server = undefined })

const builder = new TronWeb({ fullHost: networks.nile.fullHost, ...(env.tronProApiKey ? { headers: { 'TRON-PRO-API-KEY': env.tronProApiKey } } : {}) })
const RANDOM_KEY = '9a'.repeat(32) // a key in no permission of any test account

/** A TRC-20 transfer of 1.5 USDT to the recipient, owned by `owner`, built by a Nile node (real reference block). */
async function transfer(owner: string, permissionId?: number): Promise<TxJson> {
  const { transaction } = await builder.transactionBuilder.triggerSmartContract(NILE_USDT, 'transfer(address,uint256)',
    { feeLimit: 100_000_000, ...(permissionId !== undefined ? { permissionId } : {}) },
    [{ type: 'address', value: nile.recipient! }, { type: 'uint256', value: AMOUNT }], owner)
  return transaction as unknown as TxJson
}

/** [variant, label, account, Permission_id, signing key labels (or RANDOM), accepted] */
const variants: Array<[string, string, string, number | undefined, string[], boolean]> = [
  ['A', 'account M signed by K1 only (weight 1 below threshold 2)', 'M', undefined, ['K1'], false],
  ['B', 'account M signed twice by K1 (duplicate signer)', 'M', undefined, ['K1', 'K1'], false],
  ['C', 'account M signed by K1 and K2 (control)', 'M', undefined, ['K1', 'K2'], true],
  ['D', 'account Z signed by its removed original key Ko', 'Z', undefined, ['Ko'], false],
  ['E', 'account Z signed by its new key Kn (control)', 'Z', undefined, ['Kn'], true],
  ['F', 'account Y, Permission_id 2 (no TriggerSmartContract), signed by Ka2', 'Y', 2, ['Ka2'], false],
  ['G', 'account Y, Permission_id 3 (TriggerSmartContract allowed), signed by Ka3 (control)', 'Y', 3, ['Ka3'], true],
  ['H', "account Y, Permission_id 2, signed by Y's owner key (not a key of permission 2)", 'Y', 2, ['Ky'], false],
  ['I', 'account Y, Permission_id 0, signed by a key in no permission of Y', 'Y', 0, ['RANDOM'], false],
]

describe('Transaction signatures satisfy the account permission', () => {
  for (const [variant, label, name, permissionId, signers, accepted] of variants) {
    // Automates: TC-SIT-023
    test(`TC-SIT-023 variant ${variant}: ${label}`, async ctx => {
      requires(ctx, { RECIPIENT_ADDRESS: nile.recipient })
      const account: NileAccount = requiresNileAccounts(ctx, [name])[name]!
      const before = await balances({ account: account.address, recipient: nile.recipient! })
      if (before.account!.token < BigInt(AMOUNT)) ctx.skip(`precondition: account ${name} holds less than 1.5 USDT: run scripts/nile_setup.py apply`)
      server = await startServer({ network: 'nile', currency: NILE_USDT, recipient: nile.recipient!, amount: AMOUNT, credentialTypes: ['transaction'] })

      const { response: first, wire, challenge } = await getRawChallenge(server.resourceUrl)
      expect(first.status, 'step 2: status').toBe(402)
      const keys = signers.map(l => l === 'RANDOM' ? RANDOM_KEY : key(account, l))
      const { envelope, txID } = signTransaction(await transfer(account.address, permissionId), keys)
      const response = await sendCredential(server.resourceUrl,
        rawCredential(challenge!, { type: 'transaction', signature: envelope }, sourceDid(NILE, account.address)))

      if (accepted) {
        const { txId } = expectReceipt(response, wire!.params.id!)
        expect.soft(response.status, 'step 3: 200').toBe(200)
        expect.soft(txId, 'receipt reference = the txID in the credential').toBe(txID.slice(2))
        expect.soft(tokenDelta(before, await balances({ account: account.address, recipient: nile.recipient! })), 'account -1.5 USDT, recipient +1.5 USDT')
          .toEqual({ account: -BigInt(AMOUNT), recipient: BigInt(AMOUNT) })
      } else {
        // The detail shows the rejection comes from the permission check, not a later step (for example the transfer simulation).
        await expectRejected(response, 'verification-failed', wire!.params.id!, /permission/i)
        expect.soft(server.chainWrites().broadcast, 'nothing broadcast').toBe(0)
        expect.soft(tokenDelta(before, await balances({ account: account.address, recipient: nile.recipient! })), 'account and recipient USDT unchanged')
          .toEqual({ account: 0n, recipient: 0n })
      }
    })
  }

  // Automates: TC-SIT-023
  test('TC-SIT-023 variant J: sponsored payment whose expiration is too short for the sponsored steps', async ctx => {
    requires(ctx, { RECIPIENT_ADDRESS: nile.recipient, RELAYER_PRIVATE_KEY: nile.relayer })
    server = await startServer({ network: 'nile', currency: NILE_USDT, recipient: nile.recipient!, amount: AMOUNT, credentialTypes: ['transaction'],
      relayerPrivateKey: nile.relayer!.privateKey, extra: sponsorshipConfig(nile.relayer!.address) })
    const { wire } = await getRawChallenge(server.resourceUrl)
    expect(wire?.request.methodDetails.resourceSponsor, 'step 2: methodDetails.resourceSponsor = true (SDK must support resource sponsorship)').toBe(true)
    expect.fail('TC-SIT-023 variant J step 3 is not automated yet: automate it once the SDK exposes resource sponsorship')
  })
})
