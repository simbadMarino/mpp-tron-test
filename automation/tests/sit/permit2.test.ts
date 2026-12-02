// SIT: permit2 credentials settled by the server (TC-SIT-007, 008, 013). The payer needs a Permit2
// allowance for the token; the relayer is the Permit2 spender and pays the fees.
// See tests/TC-SIT-TRON-method.md.
import { afterEach, describe, expect, test, type TestContext } from 'vitest'
import { recoverTypedDataAddress, type Hex } from 'viem'
import { startServer, networkTransport, type TestServer } from '../../src/server.js'
import { createClientMethod, decodeCredential, getChallenge, sendCredential, sourceDid } from '../../src/client.js'
import { MAINNET_USDT, NILE_USDT, PERMIT2, networks, type NetworkName } from '../../src/networks.js'
import { reader, type Transfer } from '../../src/chain.js'
import { mainnet, nile, type Wallet } from '../../src/wallets.js'
import { AMOUNT, base58, evmHex, expectReceipt, onChainTransaction, requires, requiresDistinct, requiresPermit2Allowance } from '../../src/sit.js'

let server: TestServer | undefined
afterEach(async () => { await server?.close(); server = undefined })

type Flow = {
  network: NetworkName; payer: Wallet; relayer: Wallet; recipient: string; currency: string; amount: string
  splits?: Array<{ recipient: string; amount: string }>
}

/** Recover the TIP-712 signer of a permit2 payload with the domain chainId of the challenge (independent of the SDK). */
async function permitSigner(payload: any, challenge: { request: any }) {
  const { chainId, permit2Address, spender } = challenge.request.methodDetails
  const batch = payload.permit.permitted.length > 1
  const permitted = payload.permit.permitted.map((p: any) => ({ token: evmHex(p.token), amount: BigInt(p.amount) }))
  return recoverTypedDataAddress({
    domain: { name: 'Permit2', chainId, verifyingContract: evmHex(permit2Address) },
    types: {
      TokenPermissions: [{ name: 'token', type: 'address' }, { name: 'amount', type: 'uint256' }],
      PaymentWitness: [{ name: 'challengeHash', type: 'bytes32' }, { name: 'externalId', type: 'string' }],
      [batch ? 'PermitBatchWitnessTransferFrom' : 'PermitWitnessTransferFrom']: [
        { name: 'permitted', type: batch ? 'TokenPermissions[]' : 'TokenPermissions' },
        { name: 'spender', type: 'address' }, { name: 'nonce', type: 'uint256' },
        { name: 'deadline', type: 'uint256' }, { name: 'witness', type: 'PaymentWitness' },
      ],
    },
    primaryType: batch ? 'PermitBatchWitnessTransferFrom' : 'PermitWitnessTransferFrom',
    message: { permitted: batch ? permitted : permitted[0], spender: evmHex(spender), nonce: BigInt(payload.permit.nonce),
      deadline: BigInt(payload.permit.deadline), witness: payload.witness },
    signature: payload.signature as Hex,
  })
}

/** Steps 1-7 of the permit2 request flow, with the checks shared by TC-SIT-007, 008 and 013. */
async function permit2Flow(ctx: TestContext, f: Flow) {
  const chain = reader(f.network)
  requiresDistinct(ctx, { payer: f.payer.address, recipient: f.recipient, ...Object.fromEntries((f.splits ?? []).map((s, i) => [`split recipient ${i + 1}`, s.recipient])) })
  await requiresPermit2Allowance(ctx, chain, f.currency, f.payer.address, PERMIT2[f.network as 'nile' | 'mainnet'], f.amount)
  const chainId = networks[f.network].chainId
  const splitTotal = (f.splits ?? []).reduce((s, x) => s + BigInt(x.amount), 0n)
  const parties: Record<string, string> = { payer: f.payer.address, recipient: f.recipient, spender: f.relayer.address,
    ...Object.fromEntries((f.splits ?? []).map((s, i) => [`split${i + 1}`, s.recipient])) }
  const snapshot = async () => Object.fromEntries(await Promise.all(Object.entries(parties).map(async ([k, a]) =>
    [k, { token: await chain.trc20Balance(f.currency, a), trx: await chain.trxBalanceSun(a), res: await chain.resources(a) }] as const)))

  const methodDetails = f.splits ? { chainId, credentialTypes: ['permit2'], permit2Address: PERMIT2[f.network as 'nile' | 'mainnet'],
    spender: f.relayer.address, splits: f.splits } : undefined
  server = await startServer({ network: f.network, currency: f.currency, recipient: f.recipient, amount: f.amount,
    credentialTypes: ['permit2'], permit2: { spender: f.relayer.address }, relayerPrivateKey: f.relayer.privateKey,
    ...(methodDetails ? { route: { methodDetails } } : {}) })
  const method = createClientMethod({ transport: networkTransport(f.network, f.payer.privateKey), chainId, currency: f.currency,
    recipients: [f.recipient, ...(f.splits ?? []).map(s => s.recipient)], maxAtomicAmount: f.amount,
    credentialTypes: ['permit2'], permit2: { spender: f.relayer.address } })
  const before = await snapshot()

  // Steps 1-2: challenge.
  const { response: first, wire, challenge } = await getChallenge(server.resourceUrl, method)
  expect(first.status, 'step 2: status').toBe(402)
  const request = wire!.request
  expect.soft(request.amount, 'request amount').toBe(f.amount)
  expect.soft(request.currency, 'request currency').toBe(f.currency)
  expect.soft(wire!.params.intent, 'intent').toBe('charge')
  expect.soft(request.methodDetails.credentialTypes, 'credentialTypes').toContain('permit2')
  expect.soft(request.methodDetails.chainId, 'methodDetails.chainId').toBe(chainId)
  expect.soft(request.methodDetails.permit2Address, 'methodDetails.permit2Address (canonical)').toBe(PERMIT2[f.network as 'nile' | 'mainnet'])
  expect.soft(request.methodDetails.spender, 'methodDetails.spender').toBe(f.relayer.address)
  expect.soft(Object.keys(request).filter(k => !['amount', 'currency', 'recipient', 'description', 'externalId', 'methodDetails'].includes(k)),
    'no TRON fields at the top level').toEqual([])
  if (f.splits) expect.soft(request.methodDetails.splits, 'methodDetails.splits').toEqual(f.splits.map(s => expect.objectContaining(s)))

  // Steps 3-4: TIP-712 Permit2 authorization, sent as credential.
  const authorization = await method.createCredential({ challenge: challenge! })
  const credential = decodeCredential(authorization)
  expect.soft(credential.payload.type, 'payload type').toBe('permit2')
  expect.soft(credential.source, 'credential source').toBe(sourceDid(chainId, f.payer.address))
  expect.soft(base58(await permitSigner(credential.payload, wire!)), 'TIP-712 signer with domain chainId of the challenge').toBe(f.payer.address)
  const response = await sendCredential(server.resourceUrl, authorization)

  // Steps 5-7: settled on chain, 200 + receipt.
  expect(response.status, 'step 7: status').toBe(200)
  const { txId } = expectReceipt(response, wire!.params.id!, chainId)
  const info = await chain.transactionInfo(txId)
  expect.soft(info?.status, 'settlement result').toBe('success')
  const tx = await onChainTransaction(txId, chain)
  expect.soft(tx.owner, 'permitWitnessTransferFrom owner_address = methodDetails.spender').toBe(f.relayer.address)

  const transfers = await chain.transfers(txId)
  const expected: Transfer[] = [
    { token: f.currency, from: f.payer.address, to: f.recipient, value: BigInt(f.amount) - splitTotal },
    ...(f.splits ?? []).map(s => ({ token: f.currency, from: f.payer.address, to: s.recipient, value: BigInt(s.amount) })),
  ]
  expect.soft(transfers, 'Transfer events, in order, in the single settling transaction').toEqual(expected)

  const after = await snapshot()
  expect.soft(after.payer!.token - before.payer!.token, 'payer token change').toBe(-BigInt(f.amount))
  expect.soft(after.recipient!.token - before.recipient!.token, 'recipient token change').toBe(BigInt(f.amount) - splitTotal)
  ;(f.splits ?? []).forEach((s, i) => expect.soft(after[`split${i + 1}`]!.token - before[`split${i + 1}`]!.token, `split ${i + 1} token change`).toBe(BigInt(s.amount)))
  expect.soft(after.payer!.trx, 'payer TRX unchanged').toBe(before.payer!.trx)
  expect.soft(after.payer!.res.energyUsed <= before.payer!.res.energyUsed, 'payer Energy not used').toBe(true)
  expect.soft(after.payer!.res.freeNetUsed + after.payer!.res.netUsed <= before.payer!.res.freeNetUsed + before.payer!.res.netUsed, 'payer Bandwidth not used').toBe(true)
  expect.soft(after.spender!.trx <= before.spender!.trx, 'spender paid the fees (TRX not increased)').toBe(true)
  expect.soft(server.handlerCalls(), 'resource handler calls').toBe(1)
}

describe('Permit2 request flow', () => {
  // Automates: TC-SIT-007
  test('TC-SIT-007 request flow completes (Nile permit2 approved)', async ctx => {
    requires(ctx, { PAYER_PRIVATE_KEY: nile.payer, RELAYER_PRIVATE_KEY: nile.relayer, RECIPIENT_ADDRESS: nile.recipient })
    await permit2Flow(ctx, { network: 'nile', payer: nile.payer!, relayer: nile.relayer!, recipient: nile.recipient!, currency: NILE_USDT, amount: AMOUNT })
  })

  // Automates: TC-SIT-008
  test('TC-SIT-008 request flow completes (Mainnet permit2 approved)', async ctx => {
    requires(ctx, { 'ALLOW_MAINNET_SPEND=1': mainnet, MAINNET_PAYER_PRIVATE_KEY: mainnet?.payer,
      MAINNET_RELAYER_PRIVATE_KEY: mainnet?.relayer, MAINNET_RECIPIENT_ADDRESS: mainnet?.recipient })
    await permit2Flow(ctx, { network: 'mainnet', payer: mainnet!.payer!, relayer: mainnet!.relayer!, recipient: mainnet!.recipient!, currency: MAINNET_USDT, amount: '10000' })
  })
})

describe('Splits', () => {
  // Automates: TC-SIT-013
  test('TC-SIT-013 splits challenge settles with permit2 credential', async ctx => {
    requires(ctx, { PAYER_PRIVATE_KEY: nile.payer, RELAYER_PRIVATE_KEY: nile.relayer, RECIPIENT_ADDRESS: nile.recipient,
      SPLIT_RECIPIENT_ADDRESS: nile.splitRecipient })
    await permit2Flow(ctx, { network: 'nile', payer: nile.payer!, relayer: nile.relayer!, recipient: nile.recipient!, currency: NILE_USDT,
      amount: AMOUNT, splits: [{ recipient: nile.splitRecipient!, amount: '500000' }] })
  })
})
