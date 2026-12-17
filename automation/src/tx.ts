// Signed TRON transactions built by hand, for credentials the SDK client would never produce: extra
// contracts, other contract types, signatures over another hash, several signers or keys outside the
// account's permissions. Independent of the SDK; uses TronWeb's protobuf encoder and its secp256k1 signer.
import { utils } from 'tronweb'
import { bytesToHex, hexToBytes, sha256, type Hex } from 'viem'

/** Transaction JSON with hex (41...) addresses and one contract, as TronWeb's protobuf encoder takes it. */
export type TxJson = { raw_data: { contract: Array<{ type: string; parameter: { type_url?: string; value: Record<string, unknown> }; Permission_id?: number }>; [field: string]: unknown } }

export type SignOptions = {
  /** Extra copies of the first contract appended to raw_data (TronWeb's encoder writes only one). */
  extraContracts?: number
  /** Hash every key signs instead of the transaction ID (SHA-256 of raw_data). */
  signHash?: Hex
}

/** Protobuf hex of the transaction signed by each key in order (private keys as 64 hex), and its transaction ID. */
export function signTransaction(tx: TxJson, keys: string[], options: SignOptions = {}): { envelope: Hex; txID: Hex } {
  const pb = utils.transaction.txJsonToPb({ visible: false, ...tx } as any)
  if (options.extraContracts) {
    const raw = pb.getRawData()
    const first = raw.getContractList()[0]!
    for (let i = 0; i < options.extraContracts; i++) raw.addContract(first)
    pb.setRawData(raw)
  }
  const txID = sha256(pb.getRawData().serializeBinary())
  const hash = hexToBytes(options.signHash ?? txID)
  for (const key of keys) pb.addSignature(hexToBytes(`0x${utils.crypto.ECKeySign(hash as any, hexToBytes(`0x${key.replace(/^0x/, '')}`) as any)}`))
  return { envelope: bytesToHex(pb.serializeBinary()), txID }
}

/** 41-prefixed hex of a TRON address given as Base58, 41-hex or 0x-hex. */
export function hex41(address: string): string {
  if (address.startsWith('T')) return utils.address.toHex(address).toLowerCase()
  const hex = address.replace(/^0x/, '').toLowerCase()
  return hex.length === 40 ? `41${hex}` : hex
}

/** Unsigned TriggerSmartContract transaction JSON (offline reference block unless one is given). */
export function triggerTransaction(owner: string, contract: string, data: Hex, options: {
  expiration?: number; refBlockBytes?: string; refBlockHash?: string; feeLimit?: number; callValue?: number; permissionId?: number
} = {}): TxJson {
  return { raw_data: {
    ref_block_bytes: options.refBlockBytes ?? '1234', ref_block_hash: options.refBlockHash ?? Math.floor(Math.random() * 2 ** 48).toString(16).padStart(16, '0'),
    expiration: options.expiration ?? Date.now() + 60_000, timestamp: Date.now(), fee_limit: options.feeLimit ?? 100_000_000,
    contract: [{ type: 'TriggerSmartContract', ...(options.permissionId !== undefined ? { Permission_id: options.permissionId } : {}),
      parameter: { type_url: 'type.googleapis.com/protocol.TriggerSmartContract', value: {
        owner_address: hex41(owner), contract_address: hex41(contract), data: data.slice(2), call_value: options.callValue ?? 0,
      } } }],
  } }
}
