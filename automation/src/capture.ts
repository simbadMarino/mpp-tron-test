// Capture everything the process writes (console and stdout/stderr) while a flow runs, to search it for secrets
// (TC-ST-030, TC-ST-031). Objects are rendered in full (no depth limit), as a structured logger would serialize them.
import { formatWithOptions } from 'node:util'
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import { once } from 'node:events'

export type Capture = { text: () => string; stop: () => void }

export function captureOutput(): Capture {
  const chunks: string[] = []
  const methods = ['log', 'info', 'warn', 'error', 'debug'] as const
  const saved = methods.map(m => console[m])
  for (const m of methods) console[m] = (...args: unknown[]) => { chunks.push(formatWithOptions({ depth: Infinity }, ...args)) }
  const writes = [process.stdout, process.stderr].map(stream => {
    const original = stream.write.bind(stream)
    stream.write = ((chunk: unknown, ...rest: unknown[]) => { chunks.push(String(chunk)); return (original as any)(chunk, ...rest) }) as typeof stream.write
    return () => { stream.write = original as typeof stream.write }
  })
  // The harness' own trace is test tooling, not SDK output: keep it out of the console while capturing.
  const trace = process.env.MPP_TRACE
  if (trace?.toLowerCase() === 'console') process.env.MPP_TRACE = '1'
  return {
    text: () => chunks.join('\n'),
    stop: () => {
      methods.forEach((m, i) => { console[m] = saved[i]! })
      writes.forEach(restore => restore())
      if (trace !== undefined) process.env.MPP_TRACE = trace
    },
  }
}

/** Status, headers and body of a response, as one searchable string (the response stays readable). */
export async function responseText(response: Response): Promise<string> {
  return `${response.status}\n${[...response.headers].map(([k, v]) => `${k}: ${v}`).join('\n')}\n${await response.clone().text()}`
}

/** The forms a hex secret can take in text: as is, lower and upper case, 0x-prefixed, base64 and base64url of its bytes. */
export function hexForms(hex: string): string[] {
  const bare = hex.replace(/^0x/, '')
  const bytes = Buffer.from(bare, 'hex')
  return [bare.toLowerCase(), bare.toUpperCase(), bytes.toString('base64'), bytes.toString('base64url')]
}

/** The forms of a text secret: as is, base64 and base64url. */
export function textForms(text: string): string[] {
  const bytes = Buffer.from(text, 'utf8')
  return [text, bytes.toString('base64').replace(/=+$/, ''), bytes.toString('base64url')]
}

/** Which of the named markers occur in the text (any of their forms). */
export function leaks(text: string, markers: Record<string, string[]>): string[] {
  return Object.entries(markers).filter(([, forms]) => forms.some(f => f.length > 0 && text.includes(f))).map(([name]) => name)
}

/** A local endpoint that answers every request with `status` and records the request headers. */
export async function recordingServer(answer: (url: string) => { status: number; headers?: Record<string, string>; body?: string }) {
  const seen: Array<{ url: string; headers: IncomingHttpHeaders }> = []
  const server: Server = createServer((req, res) => {
    seen.push({ url: req.url ?? '/', headers: req.headers })
    const { status, headers = {}, body = '' } = answer(req.url ?? '/')
    res.writeHead(status, headers).end(body)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Expected a TCP server.')
  return {
    url: `http://127.0.0.1:${address.port}`, seen,
    close: () => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections() }),
  }
}
