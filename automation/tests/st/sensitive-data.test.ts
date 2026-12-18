// ST: credentials, receipts, signer keys and node API keys never appear in logs or error responses (SYS-802).
// No network, no funds. Manual test case: ../../../tests/TC-ST-TRON-method.md (TC-ST-030)
import { inspect } from 'node:util'
import { afterEach, describe, expect, test } from 'vitest'
import { Challenge } from 'mppx'
import { createTransport, startServer, type ServerOptions, type TestServer } from '../../src/server.js'
import { createClientMethod, rawCredential, sourceDid } from '../../src/client.js'
import { chainId, payer, payerKey, permit2Simulation, recipient, signedTransaction, simulatedTransport, testAddress, token, transferData } from '../../src/sim.js'
import { PERMIT2 } from '../../src/networks.js'
import { toBase58Address, type TronTransport } from '../../src/sdk.js'
import { captureOutput, hexForms, leaks, recordingServer, responseText, textForms } from '../../src/capture.js'

const closers: Array<() => Promise<void>> = []
afterEach(async () => { lastNode = undefined; await Promise.all(closers.splice(0).map(c => c())) })

const AMOUNT = '1000000'
const RELAYER_KEY = '5'.repeat(64) // the Permit2 spender in permit2Simulation()
const API_KEY = 'tc-st-030-node-api-key-6f1d2c'

/** A node that fails every call with HTTP 500 (and echoes nothing). The last one is kept to check what it received. */
let lastNode: Awaited<ReturnType<typeof recordingServer>> | undefined
async function failingNode() {
  const node = await recordingServer(() => ({ status: 500, headers: { 'content-type': 'application/json' }, body: '{"Error":"internal"}' }))
  closers.push(node.close)
  return lastNode = node
}

async function server(options: ServerOptions) {
  const s = await startServer({ confirmation: { timeoutMs: 50, pollIntervalMs: 1 }, ...options })
  closers.push(s.close)
  return s
}

const simServer = (sim: ReturnType<typeof simulatedTransport>, extra: Partial<ServerOptions> = {}) =>
  server({ transport: sim.transport, currency: token, recipient, amount: AMOUNT, ...extra })

const clientFor = (transport: TronTransport, extra: Record<string, unknown> = {}) =>
  createClientMethod({ transport, chainId, currency: token, recipients: [recipient], maxAtomicAmount: AMOUNT, ...extra } as any)

/** Everything one flow left behind: captured output, response texts, thrown errors, credentials sent, receipts got. */
type Evidence = { output: string; responses: string[]; errors: string[]; errorObjects: string[]; credentials: string[]; receipts: string[] }

async function observe(flow: (e: Omit<Evidence, 'output'>) => Promise<void>): Promise<Evidence> {
  const e = { responses: [] as string[], errors: [] as string[], errorObjects: [] as string[], credentials: [] as string[], receipts: [] as string[] }
  const capture = captureOutput()
  try { await flow(e) } catch (error) {
    // The whole thrown object, as an application logging it (console.error(err), a JSON logger) would print it.
    e.errorObjects.push(inspect(error, { depth: Infinity }))
    e.errors.push(error instanceof Error ? `${error.message}\n${error.stack}\n${String((error as any).cause ?? '')}` : String(error)) }
  finally { capture.stop() }
  return { ...e, output: capture.text() }
}

/** Request a challenge, create a credential with `method`, send it; record everything. */
async function pay(e: Omit<Evidence, 'output'>, s: TestServer, method: ReturnType<typeof clientFor>, change?: (c: Challenge.Challenge) => Promise<string>) {
  const first = await fetch(s.resourceUrl)
  e.responses.push(await responseText(first))
  if (first.status !== 402) return
  const challenge = Challenge.fromResponse(first, { methods: [method] })
  const credential = change ? await change(challenge) : await method.createCredential({ challenge })
  e.credentials.push(credential.replace(/^Payment\s+/i, ''))
  const response = await fetch(s.resourceUrl, { headers: { authorization: credential } })
  e.responses.push(await responseText(response))
  const r = response.headers.get('payment-receipt')
  if (r) e.receipts.push(r)
}

const secrets = { 'payer signer key': hexForms(payerKey), 'relayer signer key': hexForms(RELAYER_KEY), 'node API key': textForms(API_KEY) }

const variants: Array<[string, string, (e: Omit<Evidence, 'output'>) => Promise<void>]> = [
  ['A', 'a successful transaction charge', async e => {
    const sim = simulatedTransport()
    await pay(e, await simServer(sim), clientFor(sim.transport))
  }],
  ['B', 'a successful permit2 charge (the relayer signs and submits)', async e => {
    const sim = permit2Simulation()
    const s = await server({ transport: sim.server, currency: token, recipient, amount: AMOUNT, credentialTypes: ['permit2'], permit2: { spender: sim.spender },
      route: { methodDetails: { chainId, credentialTypes: ['permit2'], permit2Address: PERMIT2.nile, spender: sim.spender } } })
    await pay(e, s, clientFor(sim.client, { credentialTypes: ['permit2'], permit2: { spender: sim.spender } }))
  }],
  ['C', 'a rejected credential (transfer to another recipient)', async e => {
    const sim = simulatedTransport()
    await pay(e, await simServer(sim), clientFor(sim.transport), async c => rawCredential(c,
      { type: 'transaction', signature: await signedTransaction(token, transferData(testAddress('7')), 3_030) }, sourceDid(chainId, toBase58Address(payer))))
  }],
  ['D', 'a malformed credential', async e => {
    const sim = simulatedTransport()
    await pay(e, await simServer(sim), clientFor(sim.transport), async () => `Payment ${Buffer.from('not json').toString('base64url')}`)
  }],
  ['E', 'the server transport, carrying the API key, gets HTTP 500 from the node', async e => {
    const node = await failingNode()
    const sim = simulatedTransport()
    await pay(e, await server({ transport: createTransport(node.url, chainId, undefined, API_KEY), currency: token, recipient, amount: AMOUNT }), clientFor(sim.transport))
  }],
  ['F', 'the node fails after the broadcast (outcome unknown)', async e => {
    const sim = simulatedTransport()
    const s = await simServer(sim)
    const method = clientFor(sim.transport)
    const first = await fetch(s.resourceUrl)
    const credential = await method.createCredential({ challenge: Challenge.fromResponse(first, { methods: [method] }) })
    e.credentials.push(credential.replace(/^Payment\s+/i, ''))
    sim.flags.rpcFailure = true
    e.responses.push(await responseText(await fetch(s.resourceUrl, { headers: { authorization: credential } })))
  }],
  ['G', "the client's own node calls fail while it builds a credential", async e => {
    const node = await failingNode()
    const sim = simulatedTransport()
    await pay(e, await simServer(sim), clientFor(createTransport(node.url, chainId, payerKey, API_KEY)))
  }],
]

describe('Sensitive data never appears in logs or error responses (ST)', () => {
  for (const [variant, label, flow] of variants) {
    // Automates: TC-ST-030
    test(`TC-ST-030 variant ${variant} no key, credential or receipt leaks: ${label}`, async () => {
      const e = await observe(flow)
      const everywhere = [e.output, ...e.responses, ...e.errors].join('\n')
      const logsAndErrors = [e.output, ...e.errors].join('\n')
      expect.soft(leaks(everywhere, secrets), 'step 3: no signer key or node API key in output, responses or error messages').toEqual([])
      const sentCredentials = Object.fromEntries(e.credentials.map((c, i) => [`credential ${i + 1}`, [c]]))
      expect.soft(leaks(logsAndErrors, sentCredentials), 'step 3: no credential in log output or error messages').toEqual([])
      expect.soft(leaks(e.responses.join('\n'), sentCredentials), 'step 3: no credential echoed in a response').toEqual([])
      const gotReceipts = Object.fromEntries(e.receipts.map((r, i) => [`receipt ${i + 1}`, [r]]))
      expect.soft(leaks(logsAndErrors, gotReceipts), 'step 3: no receipt in log output or error messages').toEqual([])
      expect.soft(leaks(e.errorObjects.join('\n'), secrets), 'step 3: no signer key or node API key inside a thrown error object').toEqual([])
      if (['E', 'G'].includes(variant))
        expect.soft(lastNode?.seen.some(r => r.headers['tron-pro-api-key'] === API_KEY), 'the failing node was called with the API key').toBe(true)
      if (['A', 'B'].includes(variant)) expect.soft(e.receipts.length, 'the flow ends as usual: a receipt was issued').toBe(1)
    })
  }
})
