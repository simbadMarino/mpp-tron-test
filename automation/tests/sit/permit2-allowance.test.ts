// SIT: the client checks its Permit2 allowance and token balance before signing (TC-SIT-022, SYS-322).
// Each variant uses a fresh payer, because the main payer already holds a Permit2 allowance. The fresh
// accounts keep their leftover TRX (and unpaid USDT) on Nile. See tests/TC-SIT-TRON-method.md.
import { afterEach, describe, expect, test } from 'vitest'
import { networkTransport, startServer, type CredentialType, type TestServer } from '../../src/server.js'
import { createClientMethod, decodeCredential, getChallenge, sendCredential } from '../../src/client.js'
import { NILE_USDT, PERMIT2 } from '../../src/networks.js'
import { approveToken, freshAccount, nile, sendTrc20, sendTrx, type Wallet } from '../../src/wallets.js'
import type { TronTransport } from '../../src/sdk.js'
import { AMOUNT, NILE, balances, expectReceipt, nileReader, requires, requiresDistinct, tokenDelta } from '../../src/sit.js'

const SPLIT = '500000'
const TRX = 1_000_000 // sun
let server: TestServer | undefined
afterEach(async () => { await server?.close(); server = undefined })

/** A fresh, activated payer: `trx` TRX, `usdt` base units of USDT, and optionally a Permit2 allowance of 1.5 USDT. */
async function freshPayer(trx: number, usdt: string | undefined, allowance: boolean): Promise<Wallet> {
  const fresh = freshAccount()
  await sendTrx(nile.payer!, fresh.address, trx * TRX)
  if (usdt) await sendTrc20(nile.payer!, NILE_USDT, fresh.address, usdt)
  if (allowance) await approveToken(fresh, NILE_USDT, PERMIT2.nile, AMOUNT)
  expect(await nileReader.isActivated(fresh.address), 'precondition: fresh payer activated').toBe(true)
  expect(await nileReader.allowance(NILE_USDT, fresh.address, PERMIT2.nile), 'precondition: Permit2 allowance').toBe(allowance ? BigInt(AMOUNT) : 0n)
  expect(await nileReader.trc20Balance(NILE_USDT, fresh.address), 'precondition: USDT balance').toBe(BigInt(usdt ?? 0))
  return fresh
}

/** Client transport for `payer` that counts typed-data signatures (a permit2 credential needs one). */
function countingTransport(payer: Wallet) {
  let typedSignatures = 0
  const base = networkTransport('nile', payer.privateKey)
  const transport = new Proxy(base, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver)
      if (prop !== 'signTypedData' || typeof value !== 'function') return value
      return (...args: unknown[]) => { typedSignatures++; return value.apply(target, args) }
    },
  }) as TronTransport
  return { transport, typedSignatures: () => typedSignatures }
}

async function serverFor(payer: Wallet, credentialTypes: CredentialType[], splits = false) {
  server = await startServer({ network: 'nile', currency: NILE_USDT, recipient: nile.recipient!, amount: AMOUNT, credentialTypes,
    permit2: { spender: nile.relayer!.address }, relayerPrivateKey: nile.relayer!.privateKey,
    ...(credentialTypes.includes('hash') ? { hashPayer: payer.address } : {}),
    ...(splits ? { route: { methodDetails: { chainId: NILE, credentialTypes, permit2Address: PERMIT2.nile, spender: nile.relayer!.address,
      splits: [{ recipient: nile.splitRecipient!, amount: SPLIT }] } } } : {}) })
  return server
}

function clientFor(transport: TronTransport, credentialTypes: CredentialType[], recipients: string[]) {
  return createClientMethod({ transport, chainId: NILE, currency: NILE_USDT, recipients, maxAtomicAmount: AMOUNT,
    credentialTypes, permit2: { spender: nile.relayer!.address } })
}

describe('Client checks Permit2 allowance and balance before signing', () => {
  // Automates: TC-SIT-022
  test('TC-SIT-022 variant A: no allowance, hash offered next: client pays with hash', async ctx => {
    requires(ctx, { PAYER_PRIVATE_KEY: nile.payer, RELAYER_PRIVATE_KEY: nile.relayer, RECIPIENT_ADDRESS: nile.recipient })
    requiresDistinct(ctx, { payer: nile.payer!.address, recipient: nile.recipient! })
    const payer = await freshPayer(10, AMOUNT, false)
    const types: CredentialType[] = ['permit2', 'hash']
    const s = await serverFor(payer, types)
    const client = countingTransport(payer)
    const method = clientFor(client.transport, types, [nile.recipient!])
    const before = await balances({ payer: payer.address, recipient: nile.recipient! })

    const { response: first, wire, challenge } = await getChallenge(s.resourceUrl, method)
    expect(first.status, 'step 2: status').toBe(402)
    expect.soft(wire!.request.methodDetails.credentialTypes, 'step 2: credentialTypes').toEqual(types)
    const authorization = await method.createCredential({ challenge: challenge! })
    expect.soft(client.typedSignatures(), 'step 3: no typed-data signature (no permit2 credential)').toBe(0)
    expect.soft(decodeCredential(authorization).payload.type, 'step 3: credential type is the next listed type').toBe('hash')
    const response = await sendCredential(s.resourceUrl, authorization)
    expect.soft(response.status, 'step 4: status').toBe(200)
    if (response.status === 200) expectReceipt(response, wire!.params.id!)
    expect.soft(tokenDelta(before, await balances({ payer: payer.address, recipient: nile.recipient! })), 'USDT changes')
      .toEqual({ payer: -BigInt(AMOUNT), recipient: BigInt(AMOUNT) })
    expect.soft(await nileReader.allowance(NILE_USDT, payer.address, PERMIT2.nile), 'Permit2 allowance still 0 (no approve)').toBe(0n)
  })

  // Automates: TC-SIT-022
  test('TC-SIT-022 variant B: no allowance, splits challenge (permit2 only): client does not pay', async ctx => {
    requires(ctx, { PAYER_PRIVATE_KEY: nile.payer, RELAYER_PRIVATE_KEY: nile.relayer, RECIPIENT_ADDRESS: nile.recipient,
      SPLIT_RECIPIENT_ADDRESS: nile.splitRecipient })
    requiresDistinct(ctx, { payer: nile.payer!.address, recipient: nile.recipient!, accountB: nile.splitRecipient! })
    const payer = await freshPayer(1, AMOUNT, false)
    const types: CredentialType[] = ['permit2']
    const s = await serverFor(payer, types, true)
    const client = countingTransport(payer)
    const method = clientFor(client.transport, types, [nile.recipient!, nile.splitRecipient!])
    const parties = { payer: payer.address, recipient: nile.recipient!, accountB: nile.splitRecipient! }
    const before = await balances(parties)

    const { response: first, wire, challenge } = await getChallenge(s.resourceUrl, method)
    expect(first.status, 'step 2: status').toBe(402)
    expect.soft(wire!.request.methodDetails.splits, 'step 2: splits challenge').toEqual([expect.objectContaining({ recipient: nile.splitRecipient, amount: SPLIT })])
    const authorization = await method.createCredential({ challenge: challenge! }).catch(() => undefined)
    expect.soft(authorization, 'step 3: no credential created').toBeUndefined()
    expect.soft(client.typedSignatures(), 'step 3: no typed-data signature').toBe(0)
    expect.soft(s.handlerCalls(), 'nothing sent: handler did not run').toBe(0)
    expect.soft(tokenDelta(before, await balances(parties)), 'no USDT moves').toEqual({ payer: 0n, recipient: 0n, accountB: 0n })
    expect.soft(await nileReader.allowance(NILE_USDT, payer.address, PERMIT2.nile), 'Permit2 allowance still 0 (no approve)').toBe(0n)
  })

  // Automates: TC-SIT-022
  test('TC-SIT-022 variant C: allowance but no balance, hash offered next: client does not sign permit2', async ctx => {
    requires(ctx, { PAYER_PRIVATE_KEY: nile.payer, RELAYER_PRIVATE_KEY: nile.relayer, RECIPIENT_ADDRESS: nile.recipient })
    requiresDistinct(ctx, { payer: nile.payer!.address, recipient: nile.recipient! })
    const payer = await freshPayer(10, undefined, true)
    const types: CredentialType[] = ['permit2', 'hash']
    const s = await serverFor(payer, types)
    const client = countingTransport(payer)
    const method = clientFor(client.transport, types, [nile.recipient!])
    const before = await balances({ payer: payer.address, recipient: nile.recipient! })

    const { response: first, challenge } = await getChallenge(s.resourceUrl, method)
    expect(first.status, 'step 2: status').toBe(402)
    const authorization = await method.createCredential({ challenge: challenge! }).catch(() => undefined)
    expect.soft(client.typedSignatures(), 'step 3: no typed-data signature (no permit2 credential)').toBe(0)
    if (authorization) {
      expect.soft(decodeCredential(authorization).payload.type, 'step 3: not a permit2 credential').not.toBe('permit2')
      const response = await sendCredential(s.resourceUrl, authorization)
      expect.soft(response.status, 'step 4: payment not accepted').not.toBe(200)
    }
    expect.soft(s.handlerCalls(), 'handler did not run').toBe(0)
    expect.soft(tokenDelta(before, await balances({ payer: payer.address, recipient: nile.recipient! })), 'no USDT moves')
      .toEqual({ payer: 0n, recipient: 0n })
  })
})
