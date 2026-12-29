// Test server factory: one SDK charge server per test, configured per test case.
import { createServer, type Server } from 'node:http'
import { once } from 'node:events'
import { TronWeb } from 'tronweb'
import { createChargeAdapter, createTronWebTransport, ServerMppx, serverTron, Store, type TronTransport } from './sdk.js'
import { networks, type NetworkName } from './networks.js'
import { traceTransport } from './trace.js'

export type CredentialType = 'permit2' | 'authorization' | 'transaction' | 'hash'

export type ServerOptions = {
  network?: NetworkName
  /** Override the chainId the SDK is configured with (TC-SIT-004). */
  chainId?: number
  /** Override the node endpoint (TC-SIT-004 endpoint mismatch). */
  fullHost?: string
  currency: string
  recipient: string
  /** Base units, e.g. "1500000" for 1.5 USDT. */
  amount: string
  /** null leaves credentialTypes out of the charge configuration, so the SDK default applies (TC-ST-015). */
  credentialTypes?: CredentialType[] | null
  permit2?: { address?: string; spender: string }
  /** Server fee payer: relayer for permit2/authorization, Permit2 spender. */
  relayerPrivateKey?: string
  /** Payer the application vouches for on hash credentials (SDK authorizeHash). Required when "hash" is offered. */
  hashPayer?: string
  authorizeHash?: Parameters<typeof serverTron.charge>[0]['authorizeHash']
  authorizationDomain?: { name: string; version: string }
  /**
   * Per-route options, e.g. the full methodDetails with splits (SDK: "include the complete methodDetails in the
   * route options"), meta (sent as opaque), description or expires.
   */
  route?: { methodDetails?: Record<string, unknown>; externalId?: string; meta?: Record<string, string>; description?: string; expires?: string;[option: string]: unknown }
  /**
   * mppx server options: requiresAuth selects Payment-Authorization for the credential; attestation adds
   * other-authentication verifiers checked before any payment processing (TC-ST-010).
   */
  mppx?: { requiresAuth?: boolean; attestation?: NonNullable<Parameters<typeof ServerMppx.create>[0]['attestation']>; realm?: string }
  /** After the SDK accepts the payment, the handler denies delivery with this response instead of 200 (TC-ST-011). */
  denyAfterPayment?: { status: number; body: Record<string, unknown> }
  /**
   * Server parameters the SDK does not define yet (resource sponsorship, account activation). They are
   * passed through unchanged so a test can show whether the SDK honours them.
   */
  extra?: Record<string, unknown>
  /** Replace the node transport, e.g. with the simulated one for ST. */
  transport?: TronTransport
  secretKey?: string
  /** Start serving without awaiting the SDK's startup check (`ready`), like an application that forgets to (TC-ST-026 M). */
  skipReady?: boolean
  /** Store to use instead of a new in-memory one; passing the same store to a second server models a restart with a persistent store. */
  store?: ReturnType<typeof Store.memory>
  /** solidified: require a solidified block before the receipt (SYS-506 configurable option). */
  confirmation?: { timeoutMs?: number; pollIntervalMs?: number; minConfirmations?: number; solidified?: boolean }
}

/** Calls through which the server could put a transaction on chain. */
export type ChainWrites = { broadcast: number; send: number; signTransaction: number }

export type TestServer = {
  url: string
  /** Paid route. Every other path is unrouted and returns 404. */
  resourceUrl: string
  /**
   * Mark the paid resource removed (true) or restored (false). While removed, the application answers 410 Gone
   * before the payment handler runs, because the handler validates and settles in one call (TC-ST-012). An
   * application that needs the credential first can call the non-mutating mppx validateCredential() before it.
   */
  setRemoved: (removed: boolean) => void
  /** How many times the protected resource handler ran. */
  handlerCalls: () => number
  /** Transactions the server tried to sign, send or broadcast (attempts, accepted by the node or not). */
  chainWrites: () => ChainWrites
  server: Server
  close: () => Promise<void>
}

export function createTransport(fullHost: string, chainId: number, privateKey?: string, apiKey?: string): TronTransport {
  const tronWeb = new TronWeb({ fullHost, ...(privateKey ? { privateKey } : {}), ...(apiKey ? { headers: { 'TRON-PRO-API-KEY': apiKey } } : {}) })
  return createTronWebTransport(tronWeb, { chainId })
}

/** Transport for a network from automation/.env, optionally holding a key. */
export function networkTransport(network: NetworkName, privateKey?: string): TronTransport {
  const net = networks[network]
  return createTransport(net.fullHost, net.chainId, privateKey, process.env.TRON_PRO_API_KEY)
}

/** Wrap a transport so calls that can put a transaction on chain are counted. */
export function countWrites(transport: TronTransport): { transport: TronTransport; writes: () => ChainWrites } {
  const counts: ChainWrites = { broadcast: 0, send: 0, signTransaction: 0 }
  const counted = new Proxy(transport, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver)
      if (typeof value !== 'function' || !(prop in counts)) return value
      return (...args: unknown[]) => { counts[prop as keyof ChainWrites]++; return value.apply(target, args) }
    },
  })
  return { transport: counted, writes: () => ({ ...counts }) }
}

/** Secret key of every test server unless a test sets its own; tests recompute challenge ids with it (TC-ST-005). */
export const TEST_SECRET = 'automation-test-secret-0123456789abcdef'

/** Builds the SDK payment handler. Throws when the SDK rejects the configuration. */
export function createPayment(options: ServerOptions, writes = countWrites) {
  const net = networks[options.network ?? 'nile']
  const chainId = options.chainId ?? net.chainId
  const base = options.transport ?? createTransport(options.fullHost ?? net.fullHost, chainId, options.relayerPrivateKey, process.env.TRON_PRO_API_KEY)
  const counted = writes(base)
  const transport = traceTransport(counted.transport, 'server')
  const adapter = createChargeAdapter(transport, {
    timeoutMs: options.confirmation?.timeoutMs ?? 90_000,
    pollIntervalMs: options.confirmation?.pollIntervalMs ?? 1_000,
    minConfirmations: options.confirmation?.minConfirmations ?? 1,
    ...(options.confirmation?.solidified ? { solidified: true } : {}),
  })
  const hashPayer = options.hashPayer
  const authorizeHash = options.authorizeHash ?? (hashPayer ? () => hashPayer : undefined)
  const chargeMethod = serverTron.charge({
    adapter, chainId, currency: options.currency, recipient: options.recipient,
    ...(options.credentialTypes === null ? {} : { credentialTypes: options.credentialTypes ?? ['transaction'] }),
    ...(options.permit2 ? { permit2: options.permit2 } : {}),
    ...(authorizeHash ? { authorizeHash } : {}),
    ...(options.authorizationDomain ? { authorizationDomain: options.authorizationDomain } : {}),
    store: options.store ?? Store.memory(),
    ...(options.extra ?? {}),
  } as Parameters<typeof serverTron.charge>[0])
  const payment = ServerMppx.create({
    secretKey: options.secretKey ?? TEST_SECRET,
    ...(options.mppx ?? {}),
    methods: [chargeMethod],
  })
  return Object.assign(payment, { chainWrites: counted.writes, ready: chargeMethod.ready })
}

export async function startServer(options: ServerOptions): Promise<TestServer> {
  const payment = createPayment(options)
  const route = { amount: options.amount, description: 'automation test resource', ...(options.route ?? {}) }
  let calls = 0
  let removed = false
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost')
      if (req.method !== 'GET' || url.pathname !== '/resource') {
        res.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'Not found' }))
        return
      }
      if (removed) {
        res.writeHead(410, { 'content-type': 'application/problem+json' })
          .end(JSON.stringify({ type: 'about:blank', title: 'Gone', status: 410, detail: 'The resource no longer exists.' }))
        return
      }
      const result = await ServerMppx.toNodeListener(payment.charge(route as Parameters<typeof payment.charge>[0]))(req, res)
      if (result.status !== 200) return
      calls++
      if (options.denyAfterPayment) {
        res.writeHead(options.denyAfterPayment.status, { 'content-type': 'application/problem+json' }).end(JSON.stringify(options.denyAfterPayment.body))
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ content: 'paid resource' }))
    } catch (error) {
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' })
      if (!res.writableEnded) res.end(JSON.stringify({ error: String(error) }))
    }
  })
  if (!options.skipReady) await payment.ready
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Expected a TCP server.')
  const url = `http://127.0.0.1:${address.port}`
  return {
    url, resourceUrl: `${url}/resource`, setRemoved: value => { removed = value }, handlerCalls: () => calls, chainWrites: payment.chainWrites, server,
    close: () => new Promise<void>((resolve, reject) => { server.close(e => e ? reject(e) : resolve()); server.closeAllConnections() }),
  }
}
