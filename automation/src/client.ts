// Client side: the SDK client for normal payments, plus helpers to send any credential as-is
// (tests that need a credential the SDK client would refuse to build, a reused proof or an altered
// field build it themselves).
import { Challenge, Credential } from 'mppx'
import { clientTron, createChargeAdapter, Store, type TronTransport } from './sdk.js'
import type { CredentialType } from './server.js'
import { traceTransport } from './trace.js'
import { onlyChallenge } from './wire.js'

export type ClientOptions = {
  transport: TronTransport
  chainId: number
  currency: string
  recipients: string[]
  maxAtomicAmount: string
  credentialTypes?: CredentialType[]
  permit2?: { address?: string; spender: string }
  /** SDK client hook: true only once the earlier credential is known not to settle (TC-ST-025 B). */
  confirmUnpaid?: (previousCredential: string, challenge: any) => Promise<boolean>
}

export function createClientMethod(options: ClientOptions) {
  const adapter = createChargeAdapter(traceTransport(options.transport, 'client'), { timeoutMs: 90_000, pollIntervalMs: 1_000, minConfirmations: 1 })
  return clientTron.charge({
    adapter, paymentStore: Store.memory(),
    chainIds: [options.chainId], currencies: [options.currency], recipients: options.recipients,
    maxAtomicAmount: options.maxAtomicAmount, credentialTypes: options.credentialTypes ?? ['transaction'],
    ...(options.permit2 ? { permit2: options.permit2 } : {}),
    ...(options.confirmUnpaid ? { confirmUnpaid: options.confirmUnpaid } : {}),
  })
}

type ClientMethod = ReturnType<typeof createClientMethod>

/** Fetch a 402 and parse its challenge with the SDK client method. */
export async function fetchChallenge(url: string, method: ClientMethod) {
  return Challenge.fromResponse(await fetch(url), { methods: [method] })
}

/** Fetch a 402: the response, the independently decoded wire challenge, and the challenge parsed for the SDK client. */
export async function getChallenge(url: string, method: ClientMethod) {
  const response = await fetch(url)
  const ok = response.status === 402
  return { response, wire: ok ? onlyChallenge(response) : undefined, challenge: ok ? Challenge.fromResponse(response, { methods: [method] }) : undefined }
}

/** Fetch a 402 and keep the challenge exactly as sent, for credentials built by hand (rawCredential). */
export async function getRawChallenge(url: string) {
  const response = await fetch(url)
  const ok = response.status === 402
  return { response, wire: ok ? onlyChallenge(response) : undefined, challenge: ok ? Challenge.fromResponse(response) : undefined }
}

/** Send a serialized credential exactly as given. */
export function sendCredential(url: string, authorization: string) {
  return fetch(url, { headers: { authorization } })
}

/** A credential built by hand: the challenge echoed unchanged, any payload, optional source DID. */
export function rawCredential(challenge: Challenge.Challenge, payload: Record<string, unknown>, source?: string): string {
  return Credential.serialize(Credential.from({ challenge, payload, ...(source ? { source } : {}) }))
}

/** did:pkh source for a TRON payer. */
export const sourceDid = (chainId: number, address: string) => `did:pkh:tron:${chainId}:${address}`

/** The credential JSON inside an Authorization header (independent of the SDK's parser). */
export function decodeCredential(authorization: string): { challenge: Record<string, any>; payload: Record<string, any>; source?: string } {
  return JSON.parse(Buffer.from(authorization.replace(/^Payment\s+/i, ''), 'base64url').toString('utf8'))
}

/** Re-serialize a credential after changing it, e.g. to swap the payload for another type. */
export function alterCredential(authorization: string, change: (credential: Credential.Credential) => void): string {
  const credential = Credential.deserialize(authorization)
  change(credential)
  return Credential.serialize(credential)
}

/**
 * A challenge built by hand and signed with the server secret, so it passes the HMAC check but not the
 * server's own request checks. Tests use it to hand the client terms a conforming server would never issue.
 */
export function serverSignedChallenge(issued: { params: Record<string, string> }, request: Record<string, unknown>, secretKey: string,
  params: { expires?: string; description?: string; digest?: string } = {}): Challenge.Challenge<any, any, any> {
  const { realm, method, intent, expires } = issued.params
  return Challenge.from({ realm, method, intent, request, expires, ...params, secretKey } as any)
}
