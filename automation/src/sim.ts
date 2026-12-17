// Simulated TRON node for system tests (ST): the real SDK client and server run against it,
// with no network access and no funds. Adapted from the simulated transport in
// aziz1975/tron-mpp-sdk-app-test (test/helpers.ts).
import { TronWeb, utils, type Types } from 'tronweb'
import { bytesToHex, decodeFunctionData, encodeFunctionData, hexToBytes, keccak256, parseAbi, toBytes, type Address, type Hex } from 'viem'
import { createTronWebTransport, normalizeAddress, toBase58Address, TransactionNotSubmittedError, type TronTransport } from './sdk.js'
import { networks } from './networks.js'

// Public deterministic test keys. Never fund these addresses.
export const payerKey = '1'.repeat(64)
export const payerWallet = new TronWeb({ fullHost: 'http://127.0.0.1:1', privateKey: payerKey })
export const payer = normalizeAddress(payerWallet.defaultAddress.base58 as string)
export const recipient = normalizeAddress(TronWeb.address.fromPrivateKey('3'.repeat(64)) as string)
export const token = normalizeAddress(TronWeb.address.fromPrivateKey('4'.repeat(64)) as string)
export const chainId = networks.nile.chainId
const transferAbi = parseAbi(['function transfer(address,uint256)'])
const permit2Abi = parseAbi([
  'function permitWitnessTransferFrom(((address token,uint256 amount) permitted,uint256 nonce,uint256 deadline) permit,(address to,uint256 requestedAmount) transferDetails,address owner,bytes32 witness,string witnessTypeString,bytes signature)',
  'function permitWitnessTransferFrom(((address token,uint256 amount)[] permitted,uint256 nonce,uint256 deadline) permit,(address to,uint256 requestedAmount)[] transferDetails,address owner,bytes32 witness,string witnessTypeString,bytes signature)',
])

/** Transfer logs the Permit2 contract would emit for a permitWitnessTransferFrom call, or undefined for other calls. */
function permit2Logs(data: Hex) {
  let call
  try { call = decodeFunctionData({ abi: permit2Abi, data }) } catch { return undefined }
  const [permit, details, owner] = call.args as unknown as [{ permitted: any }, any, Address]
  const permitted = ([] as Array<{ token: Address }>).concat(permit.permitted)
  return ([] as Array<{ to: Address; requestedAmount: bigint }>).concat(details).map((d, i) => ({
    address: (permitted[i] ?? permitted[0]!).token.slice(2), topics: [transferTopic, word(owner), word(d.to)], data: d.requestedAmount.toString(16).padStart(64, '0'),
  }))
}
const transferTopic = keccak256(toBytes('Transfer(address,address,uint256)')).slice(2)
const word = (address: Address) => address.slice(2).toLowerCase().padStart(64, '0')

export const transferData = (to: Address = recipient, amount = 1_000_000n) =>
  encodeFunctionData({ abi: transferAbi, functionName: 'transfer', args: [to, amount] })

/** An unsigned TriggerSmartContract transaction with raw_data_hex and txID, built offline. */
function unsignedTransaction(ownerHex: string, contractHex: string, input: string, sequence: number, expiration: number, feeLimit = 100_000_000) {
  const unsigned = { visible: false, raw_data: {
    ref_block_bytes: '1234', ref_block_hash: sequence.toString(16).padStart(16, '0'),
    expiration, timestamp: Date.now(), fee_limit: feeLimit,
    contract: [{ type: 'TriggerSmartContract', parameter: { type_url: 'type.googleapis.com/protocol.TriggerSmartContract', value: {
      owner_address: ownerHex, contract_address: contractHex, data: input, call_value: 0,
    } } }],
  } }
  const protobuf = utils.transaction.txJsonToPb(unsigned)
  return { ...unsigned, raw_data_hex: utils.transaction.txPbToRawDataHex(protobuf), txID: utils.transaction.txPbToTxID(protobuf).replace(/^0x/, '') }
}

/** A signed TRC-20 transfer in protobuf hex, as a transaction credential carries it. */
export async function signedTransaction(to: Address, data: Hex, sequence = 1, signer = payerWallet, expires?: string): Promise<Hex> {
  const tx = unsignedTransaction(signer.defaultAddress.hex as string, `41${to.slice(2)}`, data.slice(2), sequence,
    Math.min(Date.now() + 60_000, expires ? Date.parse(expires) : Infinity))
  const protobuf = utils.transaction.txJsonToPb(tx)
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
  /** Permit2 nonceBitmap reports every nonce as used (TC-ST-024 Q). */
  noncesUsed: boolean
  /** Refuse this many of the next broadcasts as the node would (definitive, nothing submitted); counted as broadcasts (TC-ST-025 C, D). */
  refuseBroadcasts: number
  /** Milliseconds after the broadcast before the full-node endpoint reports the transaction in a block (TC-ST-001 B). */
  includeAfterMs: number
  /** Milliseconds after the broadcast before the solidity endpoint reports it; Infinity = never (TC-ST-001 B, C). */
  solidifyAfterMs: number
}

export function simulatedTransport() {
  const flags: SimFlags = { pending: false, failed: false, wrongAmount: false, wrongRecipient: false, wrongPayer: false,
    wrongToken: false, missingLog: false, rpcFailure: false, currentBlock: 100, includeAfterMs: 0, solidifyAfterMs: 0, refuseBroadcasts: 0, noncesUsed: false }
  const counters = { signatures: 0, broadcasts: 0, queries: 0, simulations: 0 }
  const txs = new Map<Hex, { from: Address; to: Address; data: Hex }>()
  const broadcastAt = new Map<Hex, number>()
  /** When each endpoint first reported a transaction in a block (full node) or solidified, ms since epoch. */
  const timeline: { broadcast?: number; included?: number; solidified?: number; solidityQueries: number; fullNodeQueries: number } =
    { solidityQueries: 0, fullNodeQueries: 0 }
  const inspect = offlineInspector()
  const transport: TronTransport = {
    chainId, payer: toBase58Address(payer), inspectTransaction: inspect,
    call: async () => { counters.simulations++; return `0x${'0'.repeat(63)}1` },
    send: async () => { throw new Error('Unexpected relayed or native payment') },
    signTransaction: async (to, data, expires) => signedTransaction(to, data, ++counters.signatures, payerWallet, expires),
    broadcast: async envelope => {
      const tx = await inspect(envelope)
      counters.broadcasts++
      if (flags.refuseBroadcasts > 0) { flags.refuseBroadcasts--; throw new TransactionNotSubmittedError() }
      txs.set(tx.hash, tx)
      broadcastAt.set(tx.hash, timeline.broadcast = Date.now())
      return tx.hash
    },
    info: async (hash, solidified) => {
      counters.queries++
      if (solidified) timeline.solidityQueries++; else timeline.fullNodeQueries++
      if (flags.rpcFailure) throw new Error('simulated RPC outage')
      const tx = txs.get(hash)
      if (!tx || flags.pending) return {}
      if (Date.now() - broadcastAt.get(hash)! < (solidified ? flags.solidifyAfterMs : flags.includeAfterMs)) return {}
      if (solidified) timeline.solidified ??= Date.now(); else timeline.included ??= Date.now()
      const relayed = permit2Logs(tx.data)
      if (relayed) return { id: hash.slice(2), blockNumber: 100, blockTimeStamp: Date.now(), receipt: { result: flags.failed ? 'REVERT' : 'SUCCESS' }, log: relayed }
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
  return { flags, counters, transport, timeline }
}

/** What the simulated token's transfer returns to a constant call (triggerconstantcontract). */
export type TransferReturn = 'true' | 'empty' | 'false' | 'revert'

/**
 * A TronWeb bound to no network: the payer's key signs locally, transactions are built offline, and
 * triggerconstantcontract answers a transfer with the given return and balanceOf with a large balance.
 * Lets the SDK's own TronWeb transport (createTronWebTransport) run its transfer simulation offline.
 */
export function simulatedNode(transferReturn: TransferReturn) {
  const tronWeb = new TronWeb({ fullHost: 'http://127.0.0.1:1', privateKey: payerKey })
  const counters = { transferSimulations: 0 }
  let sequence = 1000
  ;(tronWeb.fullNode as any).request = async (url: string, body: { data: string }) => {
    if (url !== 'wallet/triggerconstantcontract') throw new Error(`Unexpected node call: ${url}`)
    if (body.data.startsWith('a9059cbb')) {
      counters.transferSimulations++
      if (transferReturn === 'revert') return { result: { code: 'CONTRACT_EXE_ERROR', message: 'REVERT opcode executed' },
        energy_used: 500, constant_result: [''], transaction: { ret: [{ contractRet: 'REVERT' }] } }
      const output = { true: `${'0'.repeat(63)}1`, false: '0'.repeat(64), empty: '' }[transferReturn]
      return { result: { result: true }, energy_used: 14650, constant_result: [output] }
    }
    // balanceOf and any other read: a large value.
    return { result: { result: true }, energy_used: 500, constant_result: [(10n ** 18n).toString(16).padStart(64, '0')] }
  }
  ;(tronWeb.trx as any).getChainParameters = async () => [{ key: 'getEnergyFee', value: 100 }, { key: 'getTransactionFee', value: 1000 }]
  ;(tronWeb.transactionBuilder as any).triggerSmartContract = async (contract: string, _selector: string, options: { input: string; feeLimit: number }, _params: unknown[], issuer: string) =>
    ({ result: { result: true }, transaction: unsignedTransaction(TronWeb.address.toHex(issuer), TronWeb.address.toHex(contract), options.input,
      ++sequence, Date.now() + 60_000, options.feeLimit) })
  return { tronWeb, counters }
}

/**
 * The simulated node of simulatedTransport, but with the SDK's TronWeb transport doing what a real
 * deployment does with a node: build and sign the client transfer, simulate it (client before signing,
 * server before broadcasting) and answer constant calls. Broadcast and transaction info stay simulated.
 */
export function simulatedTronWebTransport(transferReturn: TransferReturn) {
  const sim = simulatedTransport()
  const node = simulatedNode(transferReturn)
  const sdk = createTronWebTransport(node.tronWeb, { chainId })
  const transport: TronTransport = { ...sim.transport, call: sdk.call, checkTransfer: sdk.checkTransfer, signTransaction: sdk.signTransaction }
  return { ...sim, transport, node: node.counters }
}

/** A deterministic test address (never fund it), from a one-character key pattern. */
export const testAddress = (digit: string) => normalizeAddress(TronWeb.address.fromPrivateKey(digit.repeat(64)) as string)

/**
 * The simulated node with a client that broadcasts its own transfer (hash credentials). Only the client
 * transport gets a working send; the server's keeps the guard, so a server-side send still fails the test.
 */
export function withClientSend(sim: ReturnType<typeof simulatedTransport>): TronTransport {
  return { ...sim.transport, send: async (to: Address, data: Hex, _from?: Address, onPrepared?: (hash: Hex) => Promise<void>) => {
    const signed = await sim.transport.signTransaction(to, data)
    await onPrepared?.((await sim.transport.inspectTransaction(signed)).hash)
    return sim.transport.broadcast(signed)
  } } as TronTransport
}

/**
 * The simulated node set up for Permit2 (server-paid) charges, offline:
 * - server: the relayer is the Permit2 spender (a test address), with permission checks that pass;
 * - client: signs TIP-712 typed data locally with the payer key (counted in counters.signatures) and reads
 *   a large token balance and Permit2 allowance, and unused nonces, from constant calls.
 */
export function permit2Simulation() {
  const sim = simulatedTransport()
  const spender = testAddress('5')
  const signTypedData = createTronWebTransport(payerWallet, { chainId }).signTypedData!
  const large = `0x${(2n ** 128n).toString(16).padStart(64, '0')}` as Hex
  const balanceOrAllowance = /^0x(70a08231|dd62ed3e)/
  const constantCall = async (_to: Address, data: Hex) => balanceOrAllowance.test(data) ? large
    : sim.flags.noncesUsed && data.startsWith('0x4fe02b44') ? `0x${'f'.repeat(64)}` as Hex : `0x${'0'.repeat(64)}` as Hex
  // The relayer (spender) signs the transactions the server submits, with its own key and sequence.
  const spenderWallet = new TronWeb({ fullHost: 'http://127.0.0.1:1', privateKey: '5'.repeat(64) })
  let serverSequence = 10_000
  const server = { ...sim.transport, payer: toBase58Address(spender), checkSigner: async () => {}, canPayFees: async () => true, call: constantCall,
    signTransaction: (to: Address, data: Hex, expires?: string) => signedTransaction(to, data, ++serverSequence, spenderWallet, expires) } as TronTransport
  const client = { ...sim.transport,
    signTypedData: (async (data: Parameters<typeof signTypedData>[0]) => { sim.counters.signatures++; return signTypedData(data) }) as typeof signTypedData,
    call: constantCall,
  } as TronTransport
  return { ...sim, spender, server, client }
}
