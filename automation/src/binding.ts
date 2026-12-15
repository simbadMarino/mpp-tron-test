// Independent challenge-binding helpers (SYS-105, SYS-111): computed here from the spec, not with the
// SDK, so an SDK bug cannot hide in its own check.
import { createHmac } from 'node:crypto'

/** RFC 8785 (JCS) serialization for the JSON values the protocol uses: objects, arrays, strings, numbers, booleans, null. */
export function jcs(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(jcs).join(',')}]`
  const keys = Object.keys(value as Record<string, unknown>).sort()
  return `{${keys.map(k => `${JSON.stringify(k)}:${jcs((value as Record<string, unknown>)[k])}`).join(',')}}`
}

export const b64url = (text: string) => Buffer.from(text, 'utf8').toString('base64url')
export const fromB64url = (value: string) => Buffer.from(value, 'base64url').toString('utf8')

export type BoundFields = { realm: string; method: string; intent: string; request: string; expires?: string; digest?: string; header?: string; opaque?: string }

/**
 * Challenge id per base §5.1.2.1.1 (published text): realm|method|intent|request|expires|digest, then header
 * only when present, then opaque always (empty when absent); HMAC-SHA256, unpadded base64url.
 */
export function challengeId(secret: string, f: BoundFields): string {
  const slots = [f.realm, f.method, f.intent, f.request, f.expires ?? '', f.digest ?? '']
  if (f.header !== undefined) slots.push(f.header)
  slots.push(f.opaque ?? '')
  return createHmac('sha256', secret).update(slots.join('|')).digest('base64url')
}

/** The three vectors of base §5.1.2.1.1.1 (published text, read 2026-12-14). */
export const HMAC_VECTORS = {
  secret: 'test-vector-secret',
  fields: { realm: 'api.example.com', method: 'tempo', intent: 'charge', request: 'eyJhbW91bnQiOiIxMDAwMDAwIn0' },
  requestObject: { amount: '1000000' },
  opaqueObject: { pi: 'pi_123' },
  opaque: 'eyJwaSI6InBpXzEyMyJ9',
  ids: {
    legacy: 'X6v1eo7fJ76gAxqY0xN9Jd__4lUyDDYmriryOM-5FO4',
    header: 'S91xi-OFGZPMs-j7GsX0FDpIkmCcZT1P9XyV58WNy_U',
    headerOpaque: 'CJ4X1O4aTDmS59hfdhnhBtxIQjWDOf0bcrhsswwMOW8',
  },
} as const

/** The credential inside an Authorization or Payment-Authorization value, as JSON. */
export function decodePaymentValue(value: string): Record<string, any> {
  return JSON.parse(fromB64url(value.replace(/^Payment\s+/i, '')))
}

/** A credential value from JSON, encoded exactly as given (no SDK normalization). */
export function encodePaymentValue(credential: Record<string, unknown>): string {
  return `Payment ${b64url(JSON.stringify(credential))}`
}

/** How many Payment credentials a header value carries. */
export const paymentSchemes = (value: string | null | undefined) => (value?.match(/(?:^|,)\s*Payment\s+/gi) ?? []).length
