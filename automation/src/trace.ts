// Opt-in trace of what the SDK does during a test run, written as one HTML report per run.
//
//   MPP_TRACE=1        write reports/trace/run_<timestamp>.html, one section per test, in run order
//   MPP_TRACE=console  same, and print each entry to the console as it happens
//
// The global setup creates the run's data file and passes its path to the test workers (see
// global-setup.ts); each test appends its record when it finishes; the global teardown renders the
// report (trace-report.ts) and removes the data file.
//
// Two boundaries are recorded, because the SDK and mppx log nothing themselves:
//   - HTTP between client and server (global fetch): challenges, credentials, receipts and problems,
//     with their base64url parts decoded;
//   - every call the SDK makes on a TronTransport (simulate, sign, broadcast, transaction info, ...),
//     on the client and the server side, with arguments, result or error, and duration.
// Requests to other hosts (harness chain reads through tviem, event API) are listed in one line each.
// Secrets are redacted and long hex is shortened; nothing here changes what the SDK sees.
import { appendFileSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { TronWeb } from 'tronweb'
import type { TronTransport } from './sdk.js'

// Read at call time: the global setup loads .env after this module is imported.
const mode = () => (process.env.MPP_TRACE ?? '').toLowerCase()
export const tracingEnabled = () => ['1', 'true', 'console'].includes(mode())
const echo = () => mode() === 'console'
export const TRACE_DIR = resolve(import.meta.dirname, '..', 'reports', 'trace')

export type EntryKind = 'request' | 'response' | 'client-sdk' | 'server-sdk' | 'external'
export type Entry = {
  at: number; kind: EntryKind; title: string; duration?: number; status?: number; failed?: boolean
  sections: Array<[label: string, value: unknown]>
}
export const KIND_LABEL: Record<EntryKind, string> = {
  'request': 'client → server', 'response': 'server → client',
  'client-sdk': 'client SDK → TRON', 'server-sdk': 'server SDK → TRON', 'external': 'harness read',
}
type Session = { name: string; file: string; started: Date; entries: Entry[] }

let current: Session | undefined

// ---------- formatting ----------

const SECRET_KEY = /(private.?key|secret|api.?key|password|mnemonic|seed)/i
const MAX_HEX = 200

function shortHex(value: string): string {
  // 20-byte EVM-form addresses, as the SDK passes them internally: add the TRON Base58 form.
  if (/^0x[0-9a-fA-F]{40}$/.test(value)) return `${value} (${TronWeb.address.fromHex('41' + value.slice(2))})`
  if (value.length <= MAX_HEX || !/^(0x)?[0-9a-fA-F]+$/.test(value)) return value
  return `${value.slice(0, 66)}…${value.slice(-32)} (${(value.length - (value.startsWith('0x') ? 2 : 0)) / 2} bytes)`
}

/** JSON-safe copy: bigint as string, bytes as hex, secrets redacted, long hex shortened. */
export function clean(value: unknown, depth = 0): unknown {
  if (depth > 12) return '[too deep]'
  if (typeof value === 'bigint') return `${value}n`
  if (typeof value === 'string') return shortHex(value)
  if (typeof value === 'function') return `[function ${value.name || 'anonymous'}]`
  if (value instanceof Uint8Array) return shortHex('0x' + Buffer.from(value).toString('hex'))
  if (value instanceof Error) return { error: value.name, message: value.message, ...(value.cause ? { cause: clean(value.cause, depth + 1) } : {}) }
  if (Array.isArray(value)) return value.map(v => clean(v, depth + 1))
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) out[k] = SECRET_KEY.test(k) ? '[redacted]' : clean(v, depth + 1)
    return out
  }
  return value
}

function base64urlJson(value: string): unknown {
  try { return JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) } catch { return value }
}

/** Payment challenges of a WWW-Authenticate header, with the request param decoded. */
function decodeChallenges(header: string) {
  return header.split(/(?:^|,\s*)(?=Payment\s)/).filter(p => /^Payment\s/.test(p.trim())).map(part => {
    const params: Record<string, unknown> = {}
    for (const p of part.matchAll(/([A-Za-z][A-Za-z0-9_-]*)="((?:[^"\\]|\\.)*)"/g)) {
      params[p[1]!] = p[1] === 'request' || p[1] === 'opaque' ? base64urlJson(p[2]!) : p[2]
    }
    return params
  })
}

function headerObject(headers: Headers): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  headers.forEach((value, key) => {
    if (key === 'www-authenticate') out[key] = decodeChallenges(value)
    else if (key === 'authorization' && /^Payment\s+/i.test(value)) out[key] = { scheme: 'Payment', credential: decodeCredential(value.replace(/^Payment\s+/i, '')) }
    else if (key === 'payment-receipt') out[key] = base64urlJson(value)
    else if (SECRET_KEY.test(key) || key === 'tron-pro-api-key') out[key] = '[redacted]'
    else out[key] = value
  })
  return clean(out) as Record<string, unknown>
}

/** Credential JSON with the echoed challenge's request and opaque params decoded too. */
function decodeCredential(value: string): unknown {
  const credential = base64urlJson(value) as any
  const challenge = credential?.challenge
  if (challenge && typeof challenge === 'object') {
    for (const k of ['request', 'opaque']) if (typeof challenge[k] === 'string') challenge[k] = base64urlJson(challenge[k])
  }
  return credential
}

function record(entry: Omit<Entry, 'at'>) {
  if (!current) return
  const full = { at: Date.now() - current.started.getTime(), ...entry }
  current.entries.push(full)
  if (echo()) console.log(renderEntry(full, current.entries.length))
}

// ---------- HTTP ----------

const isLocal = (url: URL) => url.hostname === '127.0.0.1' || url.hostname === 'localhost'

/** Wrap global fetch once; requests are recorded only while a test session is open. */
export function installFetchTrace() {
  const original = globalThis.fetch
  if ((original as any).__mppTrace) return
  const traced = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!current) return original(input, init)
    const request = new Request(input, init)
    const url = new URL(request.url)
    const local = isLocal(url)
    const target = `${request.method} ${local ? '' : url.host}${url.pathname}${local ? url.search : ''}`
    // Local requests are logged when sent, so the server-side SDK calls they cause follow them in the timeline.
    if (local) record({ kind: 'request', title: target, sections: [['request headers', headerObject(request.headers)]] })
    const start = Date.now()
    let response: Response
    try {
      response = await original(input, init)
    } catch (error) {
      record({ kind: local ? 'response' : 'external', title: `${target} → network error`, failed: true, duration: Date.now() - start, sections: [['error', clean(error)]] })
      throw error
    }
    const duration = Date.now() - start
    if (!local) {
      record({ kind: 'external', title: `${target} → ${response.status}`, status: response.status, duration, sections: [] })
      return response
    }
    let body: unknown = ''
    try {
      const text = await response.clone().text()
      try { body = JSON.parse(text) } catch { body = text }
    } catch { body = '[unreadable]' }
    record({
      kind: 'response',
      title: `${response.status} ${response.statusText}  (for ${target})`,
      status: response.status,
      duration,
      sections: [['response headers', headerObject(response.headers)], ['response body', clean(body)]],
    })
    return response
  }
  ;(traced as any).__mppTrace = true
  globalThis.fetch = traced as typeof fetch
}

// ---------- TronTransport ----------

/** Proxy a transport so every method call the SDK makes on it is recorded. No-op when tracing is off. */
export function traceTransport<T extends TronTransport>(transport: T, side: 'client' | 'server'): T {
  if (!tracingEnabled()) return transport
  return new Proxy(transport, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver)
      if (typeof value !== 'function' || typeof prop !== 'string') return value
      return (...args: unknown[]) => {
        const start = Date.now()
        const done = (sections: Entry['sections'], failed = false) =>
          record({ kind: side === 'client' ? 'client-sdk' : 'server-sdk', title: `transport.${prop}()`, failed,
            duration: Date.now() - start, sections: [['arguments', clean(args)], ...sections] })
        let result: unknown
        try {
          result = value.apply(target, args)
        } catch (error) {
          done([['threw', clean(error)]], true)
          throw error
        }
        if (result instanceof Promise) {
          return result.then(
            r => { done([['result', clean(r)]]); return r },
            e => { done([['rejected', clean(e)]], true); throw e },
          )
        }
        done([['result', clean(result)]])
        return result
      }
    },
  })
}

// ---------- run data ----------
// During the run each test appends one JSON line to run_<timestamp>.jsonl (workers run in separate
// module contexts, so a file is the shared channel). The global teardown renders it to HTML.

export type RunHeader = { type: 'run'; started: string; sdk: string; command: string }
export type TestRecord = {
  type: 'test'; name: string; file: string; started: string
  state: string; note?: string | undefined; errors: unknown[]; entries: Entry[]
}

/** Create this run's data file (global setup). Each run gets its own timestamp; nothing is overwritten. */
export function createRunLog(header: { sdk: string; command: string }): string {
  mkdirSync(TRACE_DIR, { recursive: true })
  const started = new Date()
  const path = resolve(TRACE_DIR, `run_${started.toISOString().replace(/[:.]/g, '-')}.jsonl`)
  const line: RunHeader = { type: 'run', started: started.toISOString(), ...header }
  writeFileSync(path, JSON.stringify(line) + '\n', { flag: 'wx' })
  return path
}

/** Render the run's HTML report next to the data file (global teardown), then drop the data file. */
export async function finishRunLog(dataPath: string): Promise<string> {
  const { renderReport } = await import('./trace-report.js')
  const lines = readFileSync(dataPath, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))
  const header = lines.find(l => l.type === 'run') as RunHeader
  const tests = lines.filter(l => l.type === 'test') as TestRecord[]
  const htmlPath = dataPath.replace(/\.jsonl$/, '.html')
  writeFileSync(htmlPath, renderReport(header, tests, new Date().toISOString()), { flag: 'wx' })
  unlinkSync(dataPath)
  return htmlPath
}

export function beginSession(name: string, file: string) {
  current = { name, file, started: new Date(), entries: [] }
}

/** Close the test's session and append its record to the run data file. */
export function endSession(dataPath: string, result: { state: string; note?: string | undefined; errors: unknown[] }) {
  const s = current
  current = undefined
  if (!s) return
  const record: TestRecord = { type: 'test', name: s.name, file: s.file, started: s.started.toISOString(),
    state: result.state, ...(result.note ? { note: result.note } : {}), errors: clean(result.errors) as unknown[], entries: s.entries }
  appendFileSync(dataPath, JSON.stringify(record) + '\n')
}

/** Plain-text form of one entry, for MPP_TRACE=console. */
function renderEntry(e: Entry, n: number): string {
  const lines = [`[trace] ${n}. +${e.at} ms  ${KIND_LABEL[e.kind]}  ${e.title}${e.duration !== undefined ? `  (${e.duration} ms)` : ''}`]
  for (const [label, value] of e.sections) lines.push(`  ${label}: ${JSON.stringify(value, null, 2).replace(/\n/g, '\n  ')}`)
  return lines.join('\n')
}
