// SIT: transaction credentials, signed by the client and broadcast by the server (TC-SIT-014, 015).
// See tests/TC-SIT-TRON-method.md.
import { afterEach, describe, expect, test } from 'vitest'
import { encodeFunctionData, parseAbi } from 'viem'
import { countWrites, networkTransport, startServer, type TestServer } from '../../src/server.js'
import { createClientMethod, decodeCredential, getChallenge, getRawChallenge, sendCredential } from '../../src/client.js'
import { NILE_USDT } from '../../src/networks.js'
import { freshAccount, nile } from '../../src/wallets.js'
import { AMOUNT, NILE, accountState, requiresDistinct, balances, base58, evmHex, expectPaidFees, expectReceipt, nileReader, onChainTransaction, requires, sponsorshipConfig, tokenDelta } from '../../src/sit.js'

let server: TestServer | undefined
afterEach(async () => { await server?.close(); server = undefined })

const transferData = (to: string, amount: string) =>
  encodeFunctionData({ abi: parseAbi(['function transfer(address,uint256)']), functionName: 'transfer', args: [evmHex(to), BigInt(amount)] }).slice(2).toLowerCase()

describe('Transaction credential', () => {
  // Automates: TC-SIT-014
  test('TC-SIT-014 transaction credential settles without resource sponsorship', async ctx => {
    requires(ctx, { PAYER_PRIVATE_KEY: nile.payer, RECIPIENT_ADDRESS: nile.recipient, RELAYER_PRIVATE_KEY: nile.relayer })
    requiresDistinct(ctx, { payer: nile.payer!.address, recipient: nile.recipient })
    const payer = nile.payer!, recipient = nile.recipient!, relayer = nile.relayer!
    server = await startServer({ network: 'nile', currency: NILE_USDT, recipient, amount: AMOUNT, credentialTypes: ['transaction'],
      relayerPrivateKey: relayer.privateKey })
    const client = countWrites(networkTransport('nile', payer.privateKey))
    const method = createClientMethod({ transport: client.transport, chainId: NILE, currency: NILE_USDT, recipients: [recipient],
      maxAtomicAmount: AMOUNT, credentialTypes: ['transaction'] })
    const before = await balances({ payer: payer.address, recipient })
    const payerBefore = await accountState(payer.address)
    const relayerBefore = await nileReader.outgoingTransactionIds(relayer.address)

    // Steps 1-2.
    const { response: first, wire, challenge } = await getChallenge(server.resourceUrl, method)
    expect(first.status, 'step 2: status').toBe(402)
    expect.soft(wire!.request.methodDetails.credentialTypes, 'credentialTypes').toContain('transaction')
    expect.soft(wire!.request.methodDetails.resourceSponsor ?? false, 'resourceSponsor absent or false').toBe(false)

    // Steps 3-4: client signs without broadcasting.
    const signedAt = Date.now()
    const authorization = await method.createCredential({ challenge: challenge! })
    expect.soft(client.writes().broadcast + client.writes().send, 'client broadcast calls before sending the credential').toBe(0)
    const { payload } = decodeCredential(authorization)
    expect.soft(Object.keys(payload).sort(), 'payload is {type, signature}').toEqual(['signature', 'type'])
    expect.soft(payload.type, 'payload type').toBe('transaction')
    expect.soft(payload.signature, 'signature is hex of the signed protobuf transaction').toMatch(/^(0x)?[0-9a-fA-F]+$/)
    const { hash } = await networkTransport('nile').inspectTransaction(payload.signature)
    const response = await sendCredential(server.resourceUrl, authorization)

    // Steps 5-6.
    expect(response.status, 'step 6: status').toBe(200)
    const { txId } = expectReceipt(response, wire!.params.id!)
    // SYS-506: when the 200 arrives the transaction is already in a block with result SUCCESS.
    const atReceipt = await nileReader.transactionInfo(txId)
    expect.soft(atReceipt?.blockNumber, 'at receipt time: transaction is in a block').toBeDefined()
    expect.soft(atReceipt?.status, 'at receipt time: result SUCCESS').toBe('success')
    expect.soft(txId, 'receipt reference = txID of the credential transaction (broadcast unchanged)').toBe(hash.replace(/^0x/, '').toLowerCase())
    expect.soft(server.chainWrites(), 'server writes: one broadcast of the client transaction').toEqual({ broadcast: 1, send: 0, signTransaction: 0 })

    const { tx, contracts, value, owner } = await onChainTransaction(txId)
    expect.soft(contracts.length, 'exactly one contract').toBe(1)
    expect.soft(contracts[0]?.type, 'contract type').toBe('TriggerSmartContract')
    expect.soft(value.contract_address ? base58(String(value.contract_address)) : undefined, 'contract_address = currency').toBe(NILE_USDT)
    expect.soft(Number(value.call_value ?? 0), 'call_value').toBe(0)
    expect.soft(Number(value.call_token_value ?? 0), 'no TRC-10 value').toBe(0)
    expect.soft(String(value.data ?? '').toLowerCase(), 'data = a9059cbb + recipient + amount').toBe(transferData(recipient, AMOUNT))
    expect.soft(owner, 'owner_address = payer').toBe(payer.address)
    const raw = tx!.raw_data
    expect.soft(await nileReader.referenceBlock(String(raw.ref_block_bytes), String(raw.ref_block_hash)), 'ref_block_bytes/hash match a Nile block').toBeDefined()
    const expiration = Number(raw.expiration ?? 0)
    expect.soft(expiration > signedAt, 'expiration later than signing time').toBe(true)
    expect.soft(expiration <= Date.parse(wire!.params.expires!), 'expiration not later than challenge expires').toBe(true)
    expect.soft(Number(raw.fee_limit ?? 0) > 0, 'fee_limit > 0').toBe(true)

    const info = await nileReader.transactionInfo(txId)
    expect.soft(info?.status, 'result SUCCESS').toBe('success')
    expect.soft(await nileReader.transfers(txId), 'one Transfer payer -> recipient').toEqual([
      { token: NILE_USDT, from: payer.address, to: recipient, value: BigInt(AMOUNT) }])
    expectPaidFees('payer', info, payerBefore, await accountState(payer.address))
    expect.soft(tokenDelta(before, await balances({ payer: payer.address, recipient })), 'USDT changes').toEqual({ payer: -BigInt(AMOUNT), recipient: BigInt(AMOUNT) })
    expect.soft(await nileReader.outgoingTransactionIds(relayer.address), 'server fee payer sends no transaction').toEqual(relayerBefore)
  })

  // Automates: TC-SIT-015
  test('TC-SIT-015 transaction credential settles with resource sponsorship', async () => {
    // Steps 1-2 need no funds: with sponsorship configured the challenge must offer resourceSponsor.
    const recipient = nile.recipient ?? freshAccount().address
    server = await startServer({ network: 'nile', currency: NILE_USDT, recipient, amount: AMOUNT, credentialTypes: ['transaction'],
      ...(nile.relayer ? { relayerPrivateKey: nile.relayer.privateKey } : {}),
      extra: sponsorshipConfig(nile.relayer?.address ?? recipient) })
    const { response, wire } = await getRawChallenge(server.resourceUrl)
    expect(response.status, 'step 2: status').toBe(402)
    expect(wire!.request.methodDetails.resourceSponsor, 'step 2: methodDetails.resourceSponsor = true (SDK must support resource sponsorship)').toBe(true)
    // Steps 3-7 (delegate, broadcast, reclaim) need the SDK's sponsorship API to be automated.
    expect.fail('TC-SIT-015 steps 3-7 are not automated yet: automate them once the SDK exposes resource sponsorship')
  })
})
