// Permit2 payloads signed by the test harness (TIP-712), for credentials the SDK client would refuse to
// build or must not build: changed fields, another signer, a payer without balance or allowance.
// Independent of the SDK: mirrors the typed data the charge draft defines, with TRON addresses as 20-byte hex.
import { encodePacked, keccak256, type Hex } from 'viem'
import { signTypedData } from 'viem/accounts'
import { evmHex } from './sit.js'

export type Permit2Payload = {
  permit: { permitted: Array<{ token: string; amount: string }>; nonce: string; deadline: string }
  transferDetails: Array<{ to: string; requestedAmount: string }>
  witness: { challengeHash: Hex; externalId: string }
  signature: Hex
}

export type PermitDomain = { chainId: number; permit2Address: string; spender: string }

/** challengeHash of SYS-321: keccak256(packed(id, realm)). */
export const challengeHash = (id: string, realm: string) => keccak256(encodePacked(['string', 'string'], [id, realm]))

/** TIP-712 signature of a permit2 payload by `privateKey` (64 hex). */
export function signPermit(payload: Omit<Permit2Payload, 'signature'>, domain: PermitDomain, privateKey: string): Promise<Hex> {
  const batch = payload.permit.permitted.length > 1
  const permitted = payload.permit.permitted.map(p => ({ token: evmHex(p.token), amount: BigInt(p.amount) }))
  return signTypedData({
    privateKey: `0x${privateKey.replace(/^0x/, '')}`,
    domain: { name: 'Permit2', chainId: domain.chainId, verifyingContract: evmHex(domain.permit2Address) },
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
    message: { permitted: batch ? permitted : permitted[0], spender: evmHex(domain.spender), nonce: BigInt(payload.permit.nonce),
      deadline: BigInt(payload.permit.deadline), witness: payload.witness },
  } as any)
}

/**
 * A signed permit2 payload for a challenge with no splits: the whole amount to the recipient, a random nonce,
 * and a deadline at the earlier of the challenge expiry and 5 minutes from now (D26).
 */
export async function permit2Payload(challenge: { id: string; realm: string; expires?: string; request: Record<string, any> }, privateKey: string) {
  const { request } = challenge
  const md = request.methodDetails
  const nonce = BigInt(`0x${Buffer.from(crypto.getRandomValues(new Uint8Array(31))).toString('hex')}`).toString()
  const now = Math.floor(Date.now() / 1000)
  const deadline = Math.min(now + 300, challenge.expires ? Math.floor(Date.parse(challenge.expires) / 1000) : Infinity)
  const unsigned = {
    permit: { permitted: [{ token: request.currency, amount: request.amount }], nonce, deadline: String(deadline) },
    transferDetails: [{ to: request.recipient, requestedAmount: request.amount }],
    witness: { challengeHash: challengeHash(challenge.id, challenge.realm), externalId: request.externalId ?? '' },
  }
  return { type: 'permit2' as const, ...unsigned, signature: await signPermit(unsigned, md, privateKey) }
}
