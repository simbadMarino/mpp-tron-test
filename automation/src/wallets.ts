// Test wallets from automation/.env and the few on-chain actions the test cases do themselves
// (client-side transfers for hash credentials, funding a fresh unactivated payer). The SDK is never
// used here, so these transfers do not depend on the code under test.
import { TronWeb, utils } from 'tronweb'
import { env, networks, type NetworkName } from './networks.js'
import { reader } from './chain.js'

export type Wallet = { address: string; privateKey: string; tronWeb: TronWeb; network: NetworkName }

export function wallet(privateKey: string, network: NetworkName = 'nile'): Wallet {
  const tronWeb = new TronWeb({ fullHost: networks[network].fullHost, privateKey,
    ...(env.tronProApiKey ? { headers: { 'TRON-PRO-API-KEY': env.tronProApiKey } } : {}) })
  return { address: tronWeb.defaultAddress.base58 as string, privateKey, tronWeb, network }
}

/** Nile wallets, when configured. */
export const nile = {
  payer: env.payerPrivateKey ? wallet(env.payerPrivateKey) : undefined,
  relayer: env.relayerPrivateKey ? wallet(env.relayerPrivateKey) : undefined,
  recipient: env.recipientAddress,
  splitRecipient: env.splitRecipientAddress,
}

/** Mainnet wallets, only when spending real funds is explicitly allowed. */
export const mainnet = env.allowMainnetSpend ? {
  payer: env.mainnetPayerPrivateKey ? wallet(env.mainnetPayerPrivateKey, 'mainnet') : undefined,
  relayer: env.mainnetRelayerPrivateKey ? wallet(env.mainnetRelayerPrivateKey, 'mainnet') : undefined,
  recipient: env.mainnetRecipientAddress,
} : undefined

/** A brand-new key pair. The address is not activated until it receives TRX. */
export function freshAccount(network: NetworkName = 'nile'): Wallet {
  const account = utils.accounts.generateAccount()
  return wallet(account.privateKey, network)
}

/**
 * Sign and broadcast a TRC-20 transfer from `from`, wait until it is included, and return the txID
 * (64 lowercase hex characters, no 0x). Throws when the transfer did not happen as SYS-505 defines it:
 * result SUCCESS and exactly one Transfer event from the token contract, from `from`, to `to`, for
 * `amount`. What `transfer` returns is not checked (TRON USDT returns false on success).
 */
export async function sendTrc20(from: Wallet, token: string, to: string, amount: bigint | string): Promise<string> {
  const { transaction } = await from.tronWeb.transactionBuilder.triggerSmartContract(token, 'transfer(address,uint256)',
    { feeLimit: 100_000_000 }, [{ type: 'address', value: to }, { type: 'uint256', value: amount.toString() }], from.address)
  const signed = await from.tronWeb.trx.sign(transaction)
  const result = await from.tronWeb.trx.sendRawTransaction(signed)
  if (!(result as { result?: boolean }).result) throw new Error(`Transfer was not accepted by the node: ${JSON.stringify(result)}`)
  const info = await waitForInfo(transaction.txID, from.network)
  if (info.status !== 'success') throw new Error(`Transfer ${transaction.txID} did not succeed (${info.status}).`)
  const events = await reader(from.network).transfers(transaction.txID)
  const matches = events.length === 1 && events[0]!.token === token && events[0]!.from === from.address
    && events[0]!.to === to && events[0]!.value === BigInt(amount)
  if (!matches) throw new Error(`Transfer ${transaction.txID} has no matching Transfer event: ${JSON.stringify(events, (_, v) => typeof v === 'bigint' ? v.toString() : v)}`)
  return transaction.txID.toLowerCase()
}

/** Poll until the node returns transaction info (the transaction is included), or time out. */
export async function waitForInfo(txId: string, network: NetworkName = 'nile', timeoutMs = 90_000) {
  const r = reader(network)
  const until = Date.now() + timeoutMs
  for (;;) {
    const info = await r.transactionInfo(txId)
    if (info) return info
    if (Date.now() > until) throw new Error(`Transaction ${txId} not included after ${timeoutMs} ms.`)
    await new Promise(resolve => setTimeout(resolve, 2_000))
  }
}

/** Wait for `blocks` new blocks (about 3 s each). */
export async function waitBlocks(blocks: number, network: NetworkName = 'nile') {
  const r = reader(network)
  const start = await r.blockNumber()
  while (await r.blockNumber() < start + BigInt(blocks)) await new Promise(resolve => setTimeout(resolve, 1_500))
}

/** Send TRX (in sun) from `from` to `to` and wait until `to` holds at least that much. Activates a fresh address. */
export async function sendTrx(from: Wallet, to: string, sun: number, timeoutMs = 90_000): Promise<void> {
  const r = reader(from.network)
  const before = await r.trxBalanceSun(to)
  const result = await from.tronWeb.trx.sendTransaction(to, sun)
  if (!(result as { result?: boolean }).result) throw new Error(`TRX transfer was not accepted by the node: ${JSON.stringify(result)}`)
  const until = Date.now() + timeoutMs
  while (await r.trxBalanceSun(to) < before + BigInt(sun)) {
    if (Date.now() > until) throw new Error(`TRX transfer to ${to} not included after ${timeoutMs} ms.`)
    await new Promise(resolve => setTimeout(resolve, 2_000))
  }
}

/** TRC-20 approve from `from` for `spender`, wait until included with SUCCESS, return the txID. */
export async function approveToken(from: Wallet, token: string, spender: string, amount: bigint | string): Promise<string> {
  const { transaction } = await from.tronWeb.transactionBuilder.triggerSmartContract(token, 'approve(address,uint256)',
    { feeLimit: 100_000_000 }, [{ type: 'address', value: spender }, { type: 'uint256', value: amount.toString() }], from.address)
  const signed = await from.tronWeb.trx.sign(transaction)
  const result = await from.tronWeb.trx.sendRawTransaction(signed)
  if (!(result as { result?: boolean }).result) throw new Error(`Approve was not accepted by the node: ${JSON.stringify(result)}`)
  const info = await waitForInfo(transaction.txID, from.network)
  if (info.status !== 'success') throw new Error(`Approve ${transaction.txID} did not succeed (${info.status}).`)
  return transaction.txID.toLowerCase()
}
