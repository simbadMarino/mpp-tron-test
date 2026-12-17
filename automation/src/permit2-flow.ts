// Permit2 request flow shared by TC-SIT-007, 008 (permit2.test.ts) and TC-SIT-013 (splits.test.ts). The payer
// needs a Permit2 allowance for the token; the relayer is the Permit2 spender and pays the fees.
import { expect, type TestContext } from 'vitest'
import { decodeFunctionData, domainSeparator, encodeAbiParameters, encodeFunctionData, encodePacked, keccak256, parseAbi, recoverTypedDataAddress, toBytes, type Hex } from 'viem'
import { startServer, networkTransport, type TestServer } from './server.js'
import { createClientMethod, decodeCredential, getChallenge, sendCredential, sourceDid } from './client.js'
import { PERMIT2, networks, type NetworkName } from './networks.js'
import { reader, type Transfer } from './chain.js'
import type { Wallet } from './wallets.js'
import { accountState, base58, evmHex, expectPaidFees, expectReceipt, onChainTransaction, requiresDistinct, requiresPermit2Allowance } from './sit.js'

export type Flow = {
  network: NetworkName; payer: Wallet; relayer: Wallet; recipient: string; currency: string; amount: string
  splits?: Array<{ recipient: string; amount: string }>
  /** externalId of the route; the challenge request carries it and the witness must repeat it (SYS-321). */
  externalId?: string
  /**
   * SYS-514 checks: domainSeparator compares the SDK's Permit2 domain with DOMAIN_SEPARATOR() of the contract;
   * alteredData runs permitWitnessTransferFrom as a constant call with the permitted amount raised by one.
   */
  checks?: { domainSeparator?: boolean; alteredData?: boolean }
}

/** Selectors of the two permitWitnessTransferFrom overloads (SYS-508). */
export const PERMIT2_SELECTOR = { single: '137c29fe', batch: 'fe8ec1a7' } as const
const DOMAIN_SEPARATOR_SELECTOR = '0x3644e515'

/** Witness type string SYS-321 requires, exactly (no space after any comma). */
export const WITNESS_TYPE_STRING = 'PaymentWitness witness)PaymentWitness(bytes32 challengeHash,string externalId)TokenPermissions(address token,uint256 amount)'
const permit2Abi = parseAbi([
  'function permitWitnessTransferFrom(((address token,uint256 amount) permitted,uint256 nonce,uint256 deadline) permit,(address to,uint256 requestedAmount) transferDetails,address owner,bytes32 witness,string witnessTypeString,bytes signature)',
  'function permitWitnessTransferFrom(((address token,uint256 amount)[] permitted,uint256 nonce,uint256 deadline) permit,(address to,uint256 requestedAmount)[] transferDetails,address owner,bytes32 witness,string witnessTypeString,bytes signature)',
])

/** challengeHash of SYS-321, computed independently of the SDK. */
export const expectedChallengeHash = (id: string, realm: string) => keccak256(encodePacked(['string', 'string'], [id, realm]))

/** TIP-712 struct hash of a PaymentWitness: what Permit2 receives as `witness`. */
function witnessHash(w: { challengeHash: Hex; externalId: string }): Hex {
  const typeHash = keccak256(toBytes('PaymentWitness(bytes32 challengeHash,string externalId)'))
  return keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'bytes32' }, { type: 'bytes32' }],
    [typeHash, w.challengeHash, keccak256(toBytes(w.externalId))]))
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

const DECIMAL = /^(0|[1-9][0-9]*)$/

/** SYS-320: fields and shape of a permit2 payload; one primary entry plus one per split, primary first (SYS-213). */
function expectPermit2Payload(payload: any, f: Flow, splitTotal: bigint) {
  for (const key of ['permit', 'transferDetails', 'witness', 'signature']) expect.soft(payload?.[key], `payload.${key} present`).toBeDefined()
  const permit = payload?.permit ?? {}
  expect.soft(String(permit.nonce), 'permit.nonce: decimal integer string').toMatch(DECIMAL)
  expect.soft(typeof permit.nonce, 'permit.nonce is a string').toBe('string')
  expect.soft(typeof permit.deadline, 'permit.deadline is a string').toBe('string')
  expect.soft(String(permit.deadline), 'permit.deadline: decimal integer string').toMatch(DECIMAL)
  const deadline = Number(permit.deadline)
  expect.soft(deadline > Date.now() / 1000 && deadline < 1e11, 'permit.deadline in Unix seconds, in the future').toBe(true)

  const expected = [{ to: f.recipient, amount: BigInt(f.amount) - splitTotal }, ...(f.splits ?? []).map(s => ({ to: s.recipient, amount: BigInt(s.amount) }))]
  const permitted: any[] = Array.isArray(permit.permitted) ? permit.permitted : []
  const details: any[] = Array.isArray(payload?.transferDetails) ? payload.transferDetails : []
  expect.soft(permitted.length, 'permit.permitted: one primary entry plus one per split').toBe(expected.length)
  expect.soft(details.length, 'transferDetails: one primary entry plus one per split').toBe(expected.length)
  expected.forEach((e, i) => {
    const p = permitted[i] ?? {}
    expect.soft(p.token ? base58(String(p.token)) : undefined, `permitted[${i}].token = currency`).toBe(f.currency)
    expect.soft(typeof p.amount === 'string' && DECIMAL.test(p.amount), `permitted[${i}].amount: decimal integer string`).toBe(true)
    if (typeof p.amount === 'string' && DECIMAL.test(p.amount)) expect.soft(BigInt(p.amount) >= e.amount, `permitted[${i}].amount covers the requested amount`).toBe(true)
    const d = details[i] ?? {}
    expect.soft(d.to ? base58(String(d.to)) : undefined, `transferDetails[${i}].to (${i ? `split ${i}` : 'primary'})`).toBe(e.to)
    expect.soft(d.requestedAmount, `transferDetails[${i}].requestedAmount: exact, decimal string`).toBe(e.amount.toString())
  })
  expect.soft(payload?.signature, 'signature: 65 bytes, 0x-prefixed hex').toMatch(/^0x[0-9a-fA-F]{130}$/)
}

/**
 * Steps 1-7 of the permit2 request flow, with the checks shared by TC-SIT-007, 008 and 013. `track`
 * registers the server it starts so the calling test file closes it after the test.
 */
export async function permit2Flow(ctx: TestContext, f: Flow, track: (server: TestServer) => TestServer) {
  const chain = reader(f.network)
  requiresDistinct(ctx, { payer: f.payer.address, recipient: f.recipient, spender: f.relayer.address, ...Object.fromEntries((f.splits ?? []).map((s, i) => [`split recipient ${i + 1}`, s.recipient])) })
  await requiresPermit2Allowance(ctx, chain, f.currency, f.payer.address, PERMIT2[f.network as 'nile' | 'mainnet'], f.amount)
  const chainId = networks[f.network].chainId
  const splitTotal = (f.splits ?? []).reduce((s, x) => s + BigInt(x.amount), 0n)
  const parties: Record<string, string> = { payer: f.payer.address, recipient: f.recipient, spender: f.relayer.address,
    ...Object.fromEntries((f.splits ?? []).map((s, i) => [`split${i + 1}`, s.recipient])) }
  const snapshot = async () => Object.fromEntries(await Promise.all(Object.entries(parties).map(async ([k, a]) =>
    [k, { token: await chain.trc20Balance(f.currency, a), trx: await chain.trxBalanceSun(a), res: await chain.resources(a) }] as const)))

  const methodDetails = f.splits ? { chainId, credentialTypes: ['permit2'], permit2Address: PERMIT2[f.network as 'nile' | 'mainnet'],
    spender: f.relayer.address, splits: f.splits } : undefined
  const server = track(await startServer({ network: f.network, currency: f.currency, recipient: f.recipient, amount: f.amount,
    credentialTypes: ['permit2'], permit2: { spender: f.relayer.address }, relayerPrivateKey: f.relayer.privateKey,
    ...(methodDetails || f.externalId ? { route: { ...(methodDetails ? { methodDetails } : {}), ...(f.externalId ? { externalId: f.externalId } : {}) } } : {}) }))
  // Keep the typed data the SDK signs, to compare its domain with the contract (SYS-514).
  const signed: any[] = []
  const clientTransport = networkTransport(f.network, f.payer.privateKey)
  const signTypedData = clientTransport.signTypedData!
  const method = createClientMethod({ transport: { ...clientTransport, signTypedData: (async (data: any) => { signed.push(data); return signTypedData(data) }) as typeof signTypedData },
    chainId, currency: f.currency,
    recipients: [f.recipient, ...(f.splits ?? []).map(s => s.recipient)], maxAtomicAmount: f.amount,
    credentialTypes: ['permit2'], permit2: { spender: f.relayer.address } })
  const before = await snapshot()
  const spenderBefore = await accountState(f.relayer.address, chain)
  const spenderTxsBefore = f.splits ? await chain.outgoingTransactionIds(f.relayer.address) : []
  const permit2 = PERMIT2[f.network as 'nile' | 'mainnet']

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
  expect.soft(request.externalId, 'request externalId').toBe(f.externalId)
  if (f.splits) expect.soft(request.methodDetails.splits, 'methodDetails.splits').toEqual(f.splits.map(s => expect.objectContaining(s)))

  // Steps 3-4: TIP-712 Permit2 authorization, sent as credential.
  const authorization = await method.createCredential({ challenge: challenge! })
  const credential = decodeCredential(authorization)
  expect.soft(credential.payload.type, 'payload type').toBe('permit2')
  expect.soft(credential.source, 'credential source').toBe(sourceDid(chainId, f.payer.address))
  expect.soft(base58(await permitSigner(credential.payload, wire!)), 'TIP-712 signer with domain chainId of the challenge').toBe(f.payer.address)
  expectPermit2Payload(credential.payload, f, splitTotal)
  const witness = credential.payload.witness ?? {}
  expect.soft(witness.challengeHash, 'witness.challengeHash = keccak256(packed(challenge id, realm)), 0x-prefixed 32-byte hex')
    .toBe(expectedChallengeHash(wire!.params.id!, wire!.params.realm!))
  expect.soft(witness.externalId, 'witness.externalId = request externalId, or "" when there is none').toBe(request.externalId ?? '')

  if (f.checks?.domainSeparator) {
    // SYS-514: domain separator of the SDK's typed data = DOMAIN_SEPARATOR() of the deployed contract.
    const domain = signed[0]?.domain
    expect.soft(domain, 'SDK signed Permit2 typed data').toBeDefined()
    const onChain = await chain.constantCall(permit2, DOMAIN_SEPARATOR_SELECTOR, f.relayer.address)
    expect.soft(onChain.reverted, 'DOMAIN_SEPARATOR() readable').toBe(false)
    if (domain) expect.soft(`0x${onChain.output}`.toLowerCase(), 'SDK domain separator = DOMAIN_SEPARATOR() of Permit2')
      .toBe(domainSeparator({ domain: { ...domain, verifyingContract: evmHex(String(domain.verifyingContract)) } }).toLowerCase())
  }
  if (f.checks?.alteredData && !f.splits) {
    // SYS-514: a signature over altered data is rejected by the contract (constant call from the spender, nothing sent).
    const p = credential.payload
    const call = (amount: bigint) => encodeFunctionData({ abi: permit2Abi, functionName: 'permitWitnessTransferFrom', args: [
      { permitted: { token: evmHex(p.permit.permitted[0].token), amount }, nonce: BigInt(p.permit.nonce), deadline: BigInt(p.permit.deadline) },
      { to: evmHex(p.transferDetails[0].to), requestedAmount: BigInt(p.transferDetails[0].requestedAmount) },
      evmHex(f.payer.address), witnessHash(p.witness), WITNESS_TYPE_STRING, p.signature as Hex] })
    const amount = BigInt(p.permit.permitted[0].amount)
    const unaltered = await chain.constantCall(permit2, call(amount), f.relayer.address)
    expect.soft(unaltered.reverted, 'control: the unaltered permit does not revert as a constant call').toBe(false)
    const altered = await chain.constantCall(permit2, call(amount + 1n), f.relayer.address)
    expect.soft(altered.reverted, 'permit with permitted amount + 1 is rejected by Permit2 (signature does not match)').toBe(true)
  }
  const response = await sendCredential(server.resourceUrl, authorization)

  // Steps 5-7: settled on chain, 200 + receipt.
  expect(response.status, 'step 7: status').toBe(200)
  const { txId } = expectReceipt(response, wire!.params.id!, chainId)
  const info = await chain.transactionInfo(txId)
  expect.soft(info?.status, 'settlement result').toBe('success')
  const tx = await onChainTransaction(txId, chain)
  expect.soft(tx.owner, 'permitWitnessTransferFrom owner_address = methodDetails.spender').toBe(f.relayer.address)
  let call: ReturnType<typeof decodeFunctionData<typeof permit2Abi>> | undefined
  try { call = decodeFunctionData({ abi: permit2Abi, data: `0x${String(tx.value.data ?? '').replace(/^0x/, '')}` }) } catch { call = undefined }
  expect.soft(call?.functionName, 'settling call is permitWitnessTransferFrom').toBe('permitWitnessTransferFrom')
  expect.soft(String(tx.value.data ?? '').replace(/^0x/, '').slice(0, 8).toLowerCase(), `settling call uses the ${f.splits ? 'batch' : 'single'} overload (SYS-508)`)
    .toBe(f.splits ? PERMIT2_SELECTOR.batch : PERMIT2_SELECTOR.single)
  expect.soft(tx.value.contract_address ? base58(String(tx.value.contract_address)) : undefined, 'settling call goes to the Permit2 contract').toBe(permit2)
  if (call) {
    const [, , owner, witnessArg, typeString] = call.args
    expect.soft(base58(owner), 'call owner = payer').toBe(f.payer.address)
    expect.soft(typeString, 'witnessTypeString passed to Permit2 (SYS-321, exact)').toBe(WITNESS_TYPE_STRING)
    if (witness.challengeHash) expect.soft(witnessArg, 'witness passed to Permit2 = struct hash of the credential witness').toBe(witnessHash(witness))
  }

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
  // Energy and Bandwidth of the permitWitnessTransferFrom transaction are charged to the spender.
  expectPaidFees('spender', info, spenderBefore, await accountState(f.relayer.address, chain))
  expect.soft(server.handlerCalls(), 'resource handler calls').toBe(1)
  if (f.splits) {
    // SYS-508: the batch settles in one transaction; the spender sends nothing else for this payment.
    // TronGrid indexes account transactions with a short delay, so wait until the settling one shows.
    let sent: string[] = []
    for (let i = 0; i < 10; i++) {
      sent = (await chain.outgoingTransactionIds(f.relayer.address)).filter(id => !spenderTxsBefore.includes(id))
      if (sent.includes(txId)) break
      await new Promise(r => setTimeout(r, 2_000))
    }
    expect.soft(sent, 'spender sent only the settling transaction').toEqual([txId])
  }
}
