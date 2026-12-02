// Simulated TRON node for system tests (ST): the real SDK client and server run against it,
// with no network access and no funds. Adapted from the simulated transport in
// aziz1975/tron-mpp-sdk-app-test (test/helpers.ts).
import { TronWeb, utils, type Types } from 'tronweb'
import { bytesToHex, decodeFunctionData, encodeFunctionData, hexToBytes, keccak256, parseAbi, toBytes, type Address, type Hex } from 'viem'
import { createTronWebTransport, normalizeAddress, toBase58Address, type TronTransport } from './sdk.js'
import { networks } from './networks.js'

// Public deterministic test keys. Never fund these addresses.
export const payerKey = '1'.repeat(64)
export const payerWallet = new TronWeb({ fullHost: 'http://127.0.0.1:1', privateKey: payerKey })
export const payer = normalizeAddress(payerWallet.defaultAddress.base58 as string)
export const recipient = normalizeAddress(TronWeb.address.fromPrivateKey('3'.repeat(64)) as string)
export const token = normalizeAddress(TronWeb.address.fromPrivateKey('4'.repeat(64)) as string)
export const chainId = networks.nile.chainId
const transferAbi = parseAbi(['function transfer(address,uint256)'])
const transferTopic = keccak256(toBytes('Transfer(address,address,uint256)')).slice(2)
const word = (address: Address) => address.slice(2).toLowerCase().padStart(64, '0')

export const transferData = (to: Address = recipient, amount = 1_000_000n) =>
  encodeFunctionData({ abi: transferAbi, functionName: 'transfer', args: [to, amount] })

/** A signed TRC-20 transfer in protobuf hex, as a transaction credential carries it. */
export async function signedTransaction(to: Address, data: Hex, sequence = 1, signer = payerWallet, expires?: string): Promise<Hex> {
  const unsigned = { visible: false, raw_data: {
    ref_block_bytes: '1234', ref_block_hash: sequence.toString(16).padStart(16, '0'),
    expiration: Math.min(Date.now() + 60_000, expires ? Date.parse(expires) : Infinity), timestamp: Date.now(), fee_limit: 100_000_000,
    contract: [{ type: 'TriggerSmartContract', parameter: { type_url: 'type.googleapis.com/protocol.TriggerSmartContract', value: {
      owner_address: signer.defaultAddress.hex, contract_address: `41${to.slice(2)}`, data: data.slice(2), call_value: 0,
    } } }],
  } }
  const protobuf = utils.transaction.txJsonToPb(unsigned)
  const tx = { ...unsigned, raw_data_hex: utils.transaction.txPbToRawDataHex(protobuf), txID: utils.transaction.txPbToTxID(protobuf).replace(/^0x/, '') }
  const signed = await signer.trx.sign(tx as unknown as Types.Transaction)
  for (const signature of signed.signature) protobuf.addSignature(hexToBytes(`0x${signature}`))
  return bytesToHex(protobuf.serializeBinary())
}

function offlineInspector() {
  const node = new TronWeb({ fullHost: 'http://127.0.0.1:1' })
  // Every account counts as activated in the simulation.
  ;(node.trx as any).getAccount = async (address: string) => ({ address })
  return createTronWebTransport(node, { chainId }).inspectTransaction
}

export type SimFlags = {
  pending: boolean; failed: boolean; wrongAmount: boolean; wrongRecipient: boolean; wrongPayer: boolean
  wrongToken: boolean; missingLog: boolean; rpcFailure: boolean; currentBlock: number
}

export function simulatedTransport() {
  const flags: SimFlags = { pending: false, failed: false, wrongAmount: false, wrongRecipient: false, wrongPayer: false,
    wrongToken: false, missingLog: false, rpcFailure: false, currentBlock: 100 }
  const counters = { signatures: 0, broadcasts: 0, queries: 0, simulations: 0 }
  const txs = new Map<Hex, { from: Address; to: Address; data: Hex }>()
  const inspect = offlineInspector()
  const transport: TronTransport = {
    chainId, payer: toBase58Address(payer), inspectTransaction: inspect,
    call: async () => { counters.simulations++; return `0x${'0'.repeat(63)}1` },
    send: async () => { throw new Error('Unexpected relayed or native payment') },
    signTransaction: async (to, data, expires) => signedTransaction(to, data, ++counters.signatures, payerWallet, expires),
    broadcast: async envelope => {
      const tx = await inspect(envelope)
      counters.broadcasts++
      txs.set(tx.hash, tx)
      return tx.hash
    },
    info: async hash => {
      counters.queries++
      if (flags.rpcFailure) throw new Error('simulated RPC outage')
      const tx = txs.get(hash)
      if (!tx || flags.pending) return {}
      const { args } = decodeFunctionData({ abi: transferAbi, data: tx.data })
      return { id: hash.slice(2), blockNumber: 100, blockTimeStamp: Date.now(), receipt: { result: flags.failed ? 'REVERT' : 'SUCCESS' },
        log: flags.missingLog ? [] : [{ address: (flags.wrongToken ? recipient : tx.to).slice(2),
          topics: [transferTopic, word(flags.wrongPayer ? recipient : tx.from), word(flags.wrongRecipient ? payer : args[0])],
          data: (flags.wrongAmount ? 1n : args[1]).toString(16).padStart(64, '0'),
        }],
      }
    },
    blockNumber: async () => flags.currentBlock,
  } as TronTransport
  return { flags, counters, transport }
}
