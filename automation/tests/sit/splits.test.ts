// SIT: a challenge with splits accepts only permit2 (SYS-212). TC-SIT-010..012 send another credential
// type for a splits challenge and expect invalid-payload with nothing settled; the SDK client refuses to
// build these credentials, so the test client builds them by hand. TC-SIT-013 is the control case: the
// same splits settle with permit2 (flow in src/permit2-flow.ts). See tests/TC-SIT-TRON-method.md.
import { afterEach, describe, expect, test } from 'vitest'
import { encodeFunctionData, parseAbi, type Hex } from 'viem'
import { startServer, networkTransport, type CredentialType, type TestServer } from '../../src/server.js'
import { getRawChallenge, rawCredential, sendCredential, sourceDid } from '../../src/client.js'
import { NILE_USDT, PERMIT2, env } from '../../src/networks.js'
import { nile, sendTrc20 } from '../../src/wallets.js'
import { permit2Flow } from '../../src/permit2-flow.js'
import { AMOUNT, NILE, balances, evmHex, expectRejected, nileReader, requires, requiresDistinct, tokenDelta } from '../../src/sit.js'

const SPLIT = '500000' // account B gets 0.5 of the 1.5
let server: TestServer | undefined
afterEach(async () => { await server?.close(); server = undefined })
const track = (s: TestServer) => (server = s)

/** Server whose route offers splits; `other` is the credential type the test sends besides permit2. */
async function splitsServer(other: CredentialType, currency = NILE_USDT, extra: Partial<Parameters<typeof startServer>[0]> = {}) {
  const credentialTypes: CredentialType[] = ['permit2', other]
  server = await startServer({ network: 'nile', currency, recipient: nile.recipient!, amount: AMOUNT, credentialTypes,
    permit2: { spender: nile.relayer!.address }, relayerPrivateKey: nile.relayer!.privateKey, ...extra,
    route: { methodDetails: { chainId: NILE, credentialTypes, permit2Address: PERMIT2.nile, spender: nile.relayer!.address,
      splits: [{ recipient: nile.splitRecipient!, amount: SPLIT }] } } })
  const { response, wire, challenge } = await getRawChallenge(server.resourceUrl)
  expect(response.status, 'step 2: status').toBe(402)
  expect.soft(wire!.request.methodDetails.splits, 'step 2: methodDetails.splits has account B / 0.5').toEqual([expect.objectContaining({ recipient: nile.splitRecipient, amount: SPLIT })])
  return { wire: wire!, challenge: challenge! }
}

const walletsNeeded = () => ({ PAYER_PRIVATE_KEY: nile.payer, RELAYER_PRIVATE_KEY: nile.relayer, RECIPIENT_ADDRESS: nile.recipient,
  SPLIT_RECIPIENT_ADDRESS: nile.splitRecipient })
const parties = () => ({ payer: nile.payer!.address, recipient: nile.recipient!, accountB: nile.splitRecipient! })

describe('Splits challenge rejects non-permit2 credentials', () => {
  // Automates: TC-SIT-010
  test('TC-SIT-010 splits challenge rejects transaction credential', async ctx => {
    requires(ctx, walletsNeeded())
    requiresDistinct(ctx, { payer: nile.payer!.address, recipient: nile.recipient, 'account B': nile.splitRecipient })
    const before = await balances(parties())
    const { wire, challenge } = await splitsServer('transaction')

    // Step 3: signed, not broadcast, TRC-20 transfer of the full 1.5 to the primary recipient.
    const payerTransport = networkTransport('nile', nile.payer!.privateKey)
    const data = encodeFunctionData({ abi: parseAbi(['function transfer(address,uint256)']), functionName: 'transfer', args: [evmHex(nile.recipient!), BigInt(AMOUNT)] })
    const envelope = await payerTransport.signTransaction(evmHex(NILE_USDT), data, wire.params.expires)
    const { hash } = await payerTransport.inspectTransaction(envelope)
    const response = await sendCredential(server!.resourceUrl,
      rawCredential(challenge, { type: 'transaction', signature: envelope }, sourceDid(NILE, nile.payer!.address)))

    const { fresh } = await expectRejected(response, 'invalid-payload', wire.params.id!)
    expect.soft(fresh?.request.methodDetails.splits, 'fresh challenge still has splits').toBeDefined()
    expect.soft(server!.chainWrites().broadcast, 'server broadcasts').toBe(0)
    expect.soft(await nileReader.transactionInfo(hash), 'signed transaction not on Nile').toBeNull()
    expect.soft(tokenDelta(before, await balances(parties())), 'USDT balances unchanged').toEqual({ payer: 0n, recipient: 0n, accountB: 0n })
  })

  // Automates: TC-SIT-011
  test('TC-SIT-011 splits challenge rejects authorization credential', async ctx => {
    requires(ctx, { ...walletsNeeded(), NILE_EIP3009_TOKEN: env.eip3009Token, NILE_EIP3009_NAME: env.eip3009Name, NILE_EIP3009_VERSION: env.eip3009Version })
    requiresDistinct(ctx, { payer: nile.payer!.address, recipient: nile.recipient, 'account B': nile.splitRecipient })
    const token = env.eip3009Token!
    const domain = { name: env.eip3009Name!, version: env.eip3009Version! }
    const before = await balances(parties(), token)
    const { wire, challenge } = await splitsServer('authorization', token, { authorizationDomain: domain })
    // Precondition: for this token the challenge still offers permit2 with permit2Address.
    expect.soft(wire.request.methodDetails.credentialTypes, 'precondition: challenge offers permit2').toContain('permit2')
    expect.soft(wire.request.methodDetails.permit2Address, 'precondition: challenge has permit2Address').toBe(PERMIT2.nile)

    // Step 3: transferWithAuthorization for the full 1.5 to the primary recipient, fresh nonce.
    const now = Math.floor(Date.now() / 1000)
    const nonce = `0x${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex')}` as Hex
    const message = { from: evmHex(nile.payer!.address), to: evmHex(nile.recipient!), value: AMOUNT,
      validAfter: String(now - 60), validBefore: String(now + 240), nonce }
    const signature = await networkTransport('nile', nile.payer!.privateKey).signTypedData!({
      domain: { ...domain, chainId: NILE, verifyingContract: evmHex(token) },
      types: { TransferWithAuthorization: [
        { name: 'from', type: 'address' }, { name: 'to', type: 'address' }, { name: 'value', type: 'uint256' },
        { name: 'validAfter', type: 'uint256' }, { name: 'validBefore', type: 'uint256' }, { name: 'nonce', type: 'bytes32' }] },
      primaryType: 'TransferWithAuthorization', message,
    } as any)
    const response = await sendCredential(server!.resourceUrl, rawCredential(challenge, {
      type: 'authorization', ...message, from: nile.payer!.address, to: nile.recipient!, signature,
    }, sourceDid(NILE, nile.payer!.address)))

    const { fresh } = await expectRejected(response, 'invalid-payload', wire.params.id!)
    expect.soft(fresh?.request.methodDetails.splits, 'fresh challenge still has splits').toBeDefined()
    expect.soft(server!.chainWrites(), 'server sends nothing').toEqual({ broadcast: 0, send: 0, signTransaction: 0 })
    expect.soft(await nileReader.authorizationUsed(token, nile.payer!.address, nonce), 'authorizationState(nonce) unused').toBe(false)
    expect.soft(tokenDelta(before, await balances(parties(), token)), 'USDC balances unchanged').toEqual({ payer: 0n, recipient: 0n, accountB: 0n })
  })

  // Automates: TC-SIT-012
  test('TC-SIT-012 splits challenge rejects hash credential', async ctx => {
    requires(ctx, walletsNeeded())
    requiresDistinct(ctx, { payer: nile.payer!.address, recipient: nile.recipient, 'account B': nile.splitRecipient })
    const before = await balances(parties())
    const { wire, challenge } = await splitsServer('hash', NILE_USDT, { hashPayer: nile.payer!.address })

    // Steps 3-4: the client's own 1.5 transfer to the primary recipient, then its txID as hash credential.
    const txId = await sendTrc20(nile.payer!, NILE_USDT, nile.recipient!, AMOUNT)
    const response = await sendCredential(server!.resourceUrl,
      rawCredential(challenge, { type: 'hash', hash: txId }, sourceDid(NILE, nile.payer!.address)))

    const { fresh } = await expectRejected(response, 'invalid-payload', wire.params.id!)
    expect.soft(fresh?.request.methodDetails.splits, 'fresh challenge still has splits').toBeDefined()
    expect.soft(server!.chainWrites(), 'server sends nothing').toEqual({ broadcast: 0, send: 0, signTransaction: 0 })
    expect.soft(tokenDelta(before, await balances(parties())), 'only the client transfer moved funds')
      .toEqual({ payer: -BigInt(AMOUNT), recipient: BigInt(AMOUNT), accountB: 0n })
  })
})

describe('Splits challenge settles with permit2', () => {
  // Automates: TC-SIT-013
  test('TC-SIT-013 splits challenge settles with permit2 credential', async ctx => {
    requires(ctx, walletsNeeded())
    await permit2Flow(ctx, { network: 'nile', payer: nile.payer!, relayer: nile.relayer!, recipient: nile.recipient!, currency: NILE_USDT,
      amount: AMOUNT, splits: [{ recipient: nile.splitRecipient!, amount: SPLIT }], externalId: 'order-tc-sit-013' }, track)
  })
})
