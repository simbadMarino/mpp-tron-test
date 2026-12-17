// Read-only TRON helpers for SIT assertions: balances, resources, transaction info and
// decoded TRC-20 Transfer events. Nothing here signs or sends.
//
// Built on tviem (@tronweb3/tviem), not TronWeb, on purpose: the SDK reaches the chain through
// TronWeb, so checking its results through a separate implementation keeps a TronWeb decoding
// bug from passing unnoticed on both sides. tviem is beta; keep every use of it in this file.
import { createPublicClient, http, type Address } from '@tronweb3/tviem'
import { mainnet, nile, shasta } from '@tronweb3/tviem/chains'
import { decodeEventLog, toBase58 } from '@tronweb3/tviem/utils'
import { env, networks, type NetworkName } from './networks.js'

const chains = { nile, shasta, mainnet } as const
const trc20 = [
  { type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ name: 'owner', type: 'address' }], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'allowance', stateMutability: 'view', inputs: [{ name: 'owner', type: 'address' }, { name: 'spender', type: 'address' }], outputs: [{ type: 'uint256' }] },
  { type: 'event', name: 'Transfer', inputs: [
    { name: 'from', type: 'address', indexed: true }, { name: 'to', type: 'address', indexed: true }, { name: 'value', type: 'uint256', indexed: false },
  ] },
] as const

const eip3009 = [
  { type: 'function', name: 'authorizationState', stateMutability: 'view', inputs: [{ name: 'authorizer', type: 'address' }, { name: 'nonce', type: 'bytes32' }], outputs: [{ type: 'bool' }] },
] as const

export type Transfer ={ token: string; from: string; to: string; value: bigint }

export function reader(network: NetworkName = 'nile') {
  const client = createPublicClient({
    chain: chains[network],
    transport: http(networks[network].fullHost, env.tronProApiKey ? { apiKey: env.tronProApiKey } : {}),
  })
  const addr = (value: string) => value as Address

  return {
    client,
    async trc20Balance(token: string, owner: string): Promise<bigint> {
      // tviem requires an explicit caller (owner_address) for constant calls; balanceOf does not depend on it.
      return await client.readContract({ account: addr(owner), address: addr(token), abi: trc20, functionName: 'balanceOf', args: [addr(owner)] }) as bigint
    },
    async allowance(token: string, owner: string, spender: string): Promise<bigint> {
      return await client.readContract({ account: addr(owner), address: addr(token), abi: trc20, functionName: 'allowance', args: [addr(owner), addr(spender)] }) as bigint
    },
    async trxBalanceSun(address: string): Promise<bigint> {
      return client.getBalance({ address: addr(address) })
    },
    async isActivated(address: string): Promise<boolean> {
      return (await client.getAccount({ address: addr(address) })) !== null
    },
    async resources(address: string) {
      return client.getAccountResources({ address: addr(address) })
    },
    async chainParameters() {
      return client.getChainParameters()
    },
    /** Transaction info, or null when the node does not know the transaction (yet). */
    async transactionInfo(txId: string, confirmed = false) {
      return client.getTransactionInfo({ hash: txId.replace(/^0x/, ''), confirmed })
    },
    /** The signed transaction as included on chain (raw_data decoded from its bytes), or null. */
    async transaction(txId: string) {
      return client.getTransaction({ hash: txId.replace(/^0x/, '') })
    },
    async blockNumber(): Promise<bigint> {
      return (await client.getNowBlock()).number
    },
    async block(number: bigint | number) {
      return client.getBlock({ blockNumber: number })
    },
    /**
     * The block a transaction's TaPoS reference points to, or undefined: ref_block_bytes are the low
     * 2 bytes of the block number, ref_block_hash bytes 8..16 of its block ID.
     */
    async referenceBlock(refBlockBytes: string, refBlockHash: string) {
      const head = (await client.getNowBlock()).number
      const low = BigInt(`0x${refBlockBytes}`)
      const number = head - ((head - low) % 65536n + 65536n) % 65536n
      const block = await client.getBlock({ blockNumber: number })
      return block.blockID.slice(16, 32).toLowerCase() === refBlockHash.toLowerCase() ? block : undefined
    },
    /** IDs of the latest transactions sent from an address (TronGrid account API, newest first). */
    async outgoingTransactionIds(address: string, limit = 50): Promise<string[]> {
      const url = `${networks[network].fullHost}/v1/accounts/${address}/transactions?only_from=true&limit=${limit}`
      const res = await fetch(url, { headers: env.tronProApiKey ? { 'TRON-PRO-API-KEY': env.tronProApiKey } : {} })
      if (!res.ok) throw new Error(`TronGrid account transactions: HTTP ${res.status}`)
      const body = (await res.json()) as { data?: Array<{ txID: string }> }
      return (body.data ?? []).map(t => t.txID.toLowerCase())
    },
    /** Whether a smart contract is deployed at an address (wallet/getcontract returns {} when none is). */
    async hasContract(address: string): Promise<boolean> {
      const res = await fetch(`${networks[network].fullHost}/wallet/getcontract`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(env.tronProApiKey ? { 'TRON-PRO-API-KEY': env.tronProApiKey } : {}) },
        body: JSON.stringify({ value: address, visible: true }),
      })
      if (!res.ok) throw new Error(`wallet/getcontract: HTTP ${res.status}`)
      const body = (await res.json()) as { contract_address?: string; bytecode?: string }
      return Boolean(body.contract_address || body.bytecode)
    },
    /**
     * Constant (read-only) contract call through wallet/triggerconstantcontract, answered by the node as is:
     * reverted is true when the node reports a revert or a contract execution error. Nothing is sent on chain.
     */
    async constantCall(contract: string, data: `0x${string}`, owner: string): Promise<{ reverted: boolean; output: string; message: string }> {
      const res = await fetch(`${networks[network].fullHost}/wallet/triggerconstantcontract`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(env.tronProApiKey ? { 'TRON-PRO-API-KEY': env.tronProApiKey } : {}) },
        body: JSON.stringify({ owner_address: owner, contract_address: contract, data: data.slice(2), call_value: 0, visible: true }),
      })
      if (!res.ok) throw new Error(`wallet/triggerconstantcontract: HTTP ${res.status}`)
      const body = (await res.json()) as { result?: { result?: boolean; code?: string; message?: string }; constant_result?: string[]; transaction?: { ret?: Array<{ contractRet?: string }> } }
      let message = body.result?.message ?? ''
      if (/^(?:[0-9a-fA-F]{2})+$/.test(message)) message = Buffer.from(message, 'hex').toString('utf8')
      const reverted = body.result?.code === 'CONTRACT_EXE_ERROR' || /revert/i.test(message) || Boolean(body.transaction?.ret?.some(r => r.contractRet === 'REVERT'))
      return { reverted, output: body.constant_result?.[0] ?? '', message }
    },
    /** EIP-3009 authorizationState(authorizer, nonce) of a TRC-3009 token. */
    async authorizationUsed(token: string, authorizer: string, nonce: `0x${string}`): Promise<boolean> {
      return await client.readContract({ account: addr(authorizer), address: addr(token), abi: eip3009, functionName: 'authorizationState', args: [addr(authorizer), nonce] }) as boolean
    },
    /** TRC-20 Transfer events of a transaction, with Base58 addresses and integer values. */
    async transfers(txId: string): Promise<Transfer[]> {
      const info = await client.getTransactionInfo({ hash: txId.replace(/^0x/, '') })
      const out: Transfer[] = []
      for (const log of info?.logs ?? []) {
        let decoded
        try { decoded = decodeEventLog({ abi: trc20, data: log.data, topics: log.topics as any }) } catch { continue }
        if (decoded.eventName !== 'Transfer') continue
        const args = decoded.args as unknown as { from: string; to: string; value: bigint }
        out.push({ token: log.address ? String(log.address) : '', from: base58(args.from), to: base58(args.to), value: args.value })
      }
      return out
    },
  }
}

/** Base58Check form of an address that may come back as Base58, 41-hex or 0x-hex. */
function base58(value: string): string {
  return value.startsWith('T') ? value : toBase58(value as any)
}
