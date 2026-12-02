// Independent reading of what goes over HTTP. Tests check the wire with these helpers rather
// than with the SDK's own parsers, so an SDK parsing bug cannot hide a conformance failure.

export type WireChallenge = {
  scheme: string
  params: Record<string, string>
  /** Decoded `request` auth-param (base64url JSON). */
  request: Record<string, any>
}

function base64urlJson(value: string): any {
  return JSON.parse(Buffer.from(value, 'base64url').toString('utf8'))
}

/** All Payment challenges in the WWW-Authenticate header(s) of a response. */
export function paymentChallenges(response: Response): WireChallenge[] {
  const header = response.headers.get('www-authenticate') ?? ''
  const challenges: WireChallenge[] = []
  for (const part of header.split(/(?:^|,\s*)(?=Payment\s)/)) {
    const m = /^Payment\s+(.*)$/s.exec(part.trim())
    if (!m) continue
    const params: Record<string, string> = {}
    for (const p of m[1]!.matchAll(/([A-Za-z][A-Za-z0-9_-]*)="((?:[^"\\]|\\.)*)"/g)) params[p[1]!] = p[2]!.replace(/\\(.)/g, '$1')
    challenges.push({ scheme: 'Payment', params, request: params.request ? base64urlJson(params.request) : {} })
  }
  return challenges
}

/** The single Payment challenge of a 402, failing when there is not exactly one. */
export function onlyChallenge(response: Response): WireChallenge {
  const all = paymentChallenges(response)
  if (all.length !== 1) throw new Error(`Expected one Payment challenge, got ${all.length}.`)
  return all[0]!
}

export type Problem = { status: number; contentType: string | null; type?: string; title?: string; detail?: string }

/** RFC 9457 problem details of an error response. */
export async function problem(response: Response): Promise<Problem> {
  const contentType = response.headers.get('content-type')
  let body: any = {}
  try { body = await response.clone().json() } catch { /* not JSON */ }
  return { status: response.status, contentType, type: body.type, title: body.title, detail: body.detail }
}

export const problemType = (suffix: string) => `https://paymentauth.org/problems/${suffix}`

/** Decoded Payment-Receipt header, or undefined when absent. */
export function receipt(response: Response): Record<string, any> | undefined {
  const value = response.headers.get('payment-receipt')
  return value ? base64urlJson(value) : undefined
}
