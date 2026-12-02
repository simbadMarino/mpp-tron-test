// Shared pieces of the SIT test files: preconditions, balance snapshots, wire checks.
import { expect, type TestContext } from 'vitest'
import { TronWeb } from 'tronweb'
import { reader } from './chain.js'
import { NILE_USDT, networks } from './networks.js'
import { paymentChallenges, problem, problemType, receipt } from './wire.js'

export const AMOUNT = '1500000' // 1.5 USDT, as in the test cases
export const NILE = networks.nile.chainId
export const nileReader = reader('nile')

/**
 * Skip the test with a reason when a precondition from automation/.env is missing. A skipped test is
 * not a result: it means the environment could not run it.
 */
export function requires(ctx: TestContext, needs: Record<string, unknown>) {
  const missing = Object.entries(needs).filter(([, v]) => !v).map(([k]) => k)
  if (missing.length) ctx.skip(`missing in automation/.env: ${missing.join(', ')}`)
}

/** Skip when accounts a test case keeps apart (their balances are checked separately) are the same address. */
export function requiresDistinct(ctx: TestContext, accounts: Record<string, string | undefined>) {
  const seen = new Map<string, string>()
  for (const [name, address] of Object.entries(accounts)) {
    if (!address) continue
    const other = seen.get(address)
    if (other) ctx.skip(`precondition: ${other} and ${name} must be different addresses (both ${address})`)
    seen.set(address, name)
  }
}

/** Skip when the payer's Permit2 allowance for the token does not cover the amount (precondition of permit2 cases). */
export async function requiresPermit2Allowance(ctx: TestContext, chain: ReturnType<typeof reader>, token: string, owner: string, permit2: string, amount: string) {
  const allowance = await chain.allowance(token, owner, permit2)
  if (allowance < BigInt(amount)) ctx.skip(`precondition: payer Permit2 allowance ${allowance} < ${amount} (approve ${token} for Permit2 ${permit2} from ${owner})`)
}

/** TRC-20 and TRX balances of several addresses at one moment. */
export async function balances(addresses: Record<string, string>, token = NILE_USDT) {
  const out: Record<string, { token: bigint; trx: bigint }> = {}
  await Promise.all(Object.entries(addresses).map(async ([name, address]) => {
    const [t, trx] = await Promise.all([nileReader.trc20Balance(token, address), nileReader.trxBalanceSun(address)])
    out[name] = { token: t, trx }
  }))
  return out
}

/** Token balance change per name between two snapshots. */
export const tokenDelta = (before: Awaited<ReturnType<typeof balances>>, after: Awaited<ReturnType<typeof balances>>) =>
  Object.fromEntries(Object.keys(before).map(k => [k, after[k]!.token - before[k]!.token]))

/** Receipt reference as the charge draft requires: the txID, 64 lowercase hex, no prefix. */
export const TXID = /^[0-9a-f]{64}$/

/** Expected result shared by every rejection: 402, problem type, fresh challenge, no receipt. */
export async function expectRejected(response: Response, type: string, previousChallengeId: string, detail?: RegExp) {
  const p = await problem(response)
  expect.soft(response.status, 'status').toBe(402)
  expect.soft(p.type, 'problem type').toBe(problemType(type))
  if (detail) expect.soft(p.detail ?? '', 'problem detail').toMatch(detail)
  const fresh = paymentChallenges(response)
  expect.soft(fresh.length, 'fresh Payment challenge in WWW-Authenticate').toBe(1)
  expect.soft(fresh[0]?.params.id, 'fresh challenge has a new id').not.toBe(previousChallengeId)
  expect.soft(receipt(response), 'no Payment-Receipt').toBeUndefined()
  return { problem: p, fresh: fresh[0] }
}

/** Expected receipt fields after a successful charge (SYS-601). */
export function expectReceipt(response: Response, challengeId: string, chainId: number = NILE) {
  const r = receipt(response)
  expect.soft(r, 'Payment-Receipt present').toBeDefined()
  expect.soft(r?.method, 'receipt method').toBe('tron')
  expect.soft(r?.status, 'receipt status').toBe('success')
  expect.soft(r?.challengeId, 'receipt challengeId').toBe(challengeId)
  expect.soft(r?.chainId, 'receipt chainId (number)').toBe(chainId)
  expect.soft(r?.reference, 'receipt reference: 64 lowercase hex, no 0x').toMatch(TXID)
  return { receipt: r, txId: String(r?.reference ?? '').replace(/^0x/, '').toLowerCase() }
}

/** Base58Check form of an address given as Base58, 41-hex or 0x-hex. */
export function base58(address: string): string {
  if (address.startsWith('T')) return address
  const hex = address.replace(/^0x/, '')
  return TronWeb.address.fromHex(hex.length === 40 ? `41${hex}` : hex)
}

/** 0x-hex (20-byte, EVM form) of a TRON address, as TIP-712 and ABI encoding use it. */
export const evmHex = (address: string) => `0x${TronWeb.address.toHex(base58(address)).slice(2).toLowerCase()}` as `0x${string}`

/** Owner and first contract of a transaction as included on chain. */
export async function onChainTransaction(txId: string, chain = nileReader) {
  const tx = await chain.transaction(txId)
  const contracts = (tx?.raw_data.contract ?? []) as Array<{ type: string | number; parameter: { value: any } }>
  const value = contracts[0]?.parameter.value ?? {}
  return { tx, contracts, value, owner: value.owner_address ? base58(String(value.owner_address)) : undefined }
}

/**
 * Server parameters for resource sponsorship and account activation (SYS-215, SYS-515..517). The SDK
 * under test defines none of them; the names follow the requirements and must be aligned with the
 * SDK once it adds the feature. Passed through createPayment's `extra`.
 */
export function sponsorshipConfig(delegator: string, activation = false) {
  return {
    resourceSponsor: { delegator, maxEnergyPerPayment: 130_000, energyMargin: 10_000 },
    accountActivation: { enabled: activation, minimumAmount: '1000000', maxActivationsPerDay: 10 },
  }
}
