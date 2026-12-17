// SIT: the server rejects a broadcast the node refuses and consumes nothing (TC-SIT-025, SYS-504, D8).
// The server reaches Nile through a fault proxy (src/fault-proxy.ts) that forwards every call unchanged except
// the fault of the variant, so the refusal always comes from the real Nile node. Uses Nile accounts Z and P0
// from scripts/nile_setup.py (run `apply` just before the run: P0's free Bandwidth recovers over the day).
// Step 5 of every variant spends 1.5 test USDT from the default payer. See tests/TC-SIT-TRON-method.md.
import { afterEach, describe, expect, test, type TestContext } from 'vitest'
import { TronWeb } from 'tronweb'
import { networkTransport, startServer, type TestServer } from '../../src/server.js'
import { createClientMethod, getChallenge, rawCredential, sendCredential, sourceDid } from '../../src/client.js'
import { NILE_USDT, env, networks } from '../../src/networks.js'
import { nile, waitForInfo, type Wallet } from '../../src/wallets.js'
import { key, requiresNileAccounts } from '../../src/nile-accounts.js'
import { signTransaction, type TxJson } from '../../src/tx.js'
import { startFaultProxy, type FaultProxy } from '../../src/fault-proxy.js'
import { AMOUNT, NILE, balances, expectReceipt, expectRejected, requires, requiresDistinct, tokenDelta } from '../../src/sit.js'

let server: TestServer | undefined
let proxy: FaultProxy | undefined
afterEach(async () => { await server?.close(); await proxy?.close(); server = undefined; proxy = undefined })

const headers: Record<string, string> = env.tronProApiKey ? { 'TRON-PRO-API-KEY': env.tronProApiKey } : {}
const builder = new TronWeb({ fullHost: networks.nile.fullHost, headers })

/** A 1.5 USDT transfer to the recipient owned by `owner`, built by Nile (real reference block). */
async function transfer(owner: string): Promise<TxJson> {
  const { transaction } = await builder.transactionBuilder.triggerSmartContract(NILE_USDT, 'transfer(address,uint256)',
    { feeLimit: 100_000_000 }, [{ type: 'address', value: nile.recipient! }, { type: 'uint256', value: AMOUNT }], owner)
  return transaction as unknown as TxJson
}

async function post<T>(host: string, path: string, body: unknown = {}): Promise<T> {
  const res = await fetch(`${host}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`)
  return res.json() as Promise<T>
}

type Variant = {
  id: string; label: string
  /** Expected code in the node's answer to the server's broadcast. */
  code: RegExp
  /** Accounts from nile_setup.py the variant needs. */
  accounts?: string[]
  /** Builds the variant transaction (and turns on its proxy fault); returns the envelope and the signing account. */
  build: (ctx: TestContext, proxy: FaultProxy, payer: Wallet) => Promise<{ envelope: string; account: string; txID: string }>
}

const variants: Variant[] = [
  { id: 'A', label: 'bad signature: account Z signed by its removed key Ko', code: /^SIGERROR$/, accounts: ['Z'],
    build: async (ctx, proxy) => {
      const z = requiresNileAccounts(ctx, ['Z']).Z!
      proxy.faults.account = { address: z.address, ownerKey: z.keys.Ko!.address }
      const { envelope, txID } = signTransaction(await transfer(z.address), [key(z, 'Ko')])
      return { envelope, account: z.address, txID }
    } },
  { id: 'B', label: 'reference block of TRON mainnet, not of this chain', code: /^TAPOS_ERROR$/,
    build: async (_ctx, proxy, payer) => {
      const head = await post<{ blockID: string; block_header: { raw_data: { number: number } } }>(networks.mainnet.fullHost, '/wallet/getnowblock')
      const tx = await transfer(payer.address)
      tx.raw_data.ref_block_bytes = (head.block_header.raw_data.number & 0xffff).toString(16).padStart(4, '0')
      tx.raw_data.ref_block_hash = head.blockID.slice(16, 32)
      proxy.faults.refBlockHash = head.blockID.slice(16, 32)
      const { envelope, txID } = signTransaction(tx, [payer.privateKey])
      return { envelope, account: payer.address, txID }
    } },
  { id: 'C', label: 'expired transaction: the proxy holds the broadcast past its expiration', code: /^TRANSACTION_EXPIRATION_ERROR$/,
    build: async (_ctx, proxy, payer) => {
      // Short expiration so the hold stays inside TronWeb's 30-second HTTP timeout.
      const tx = await transfer(payer.address)
      const expiration = Date.now() + 15_000
      tx.raw_data.expiration = expiration
      proxy.faults.holdBroadcastUntil = expiration + 5_000
      const { envelope, txID } = signTransaction(tx, [payer.privateKey])
      return { envelope, account: payer.address, txID }
    } },
  { id: 'D', label: 'insufficient bandwidth or balance: account P0 with 0 TRX and no free Bandwidth', code: /BANDWITH|BANDWIDTH|BALANCE/i, accounts: ['P0'],
    build: async ctx => {
      const p0 = requiresNileAccounts(ctx, ['P0']).P0!
      const { envelope, txID } = signTransaction(await transfer(p0.address), [key(p0, 'K')])
      return { envelope, account: p0.address, txID }
    } },
  { id: 'E', label: 'contract validation error: fee_limit above the chain maximum', code: /^CONTRACT_VALIDATE_ERROR$/,
    build: async (_ctx, _proxy, payer) => {
      const params = await post<{ chainParameter: Array<{ key: string; value?: number }> }>(networks.nile.fullHost, '/wallet/getchainparameters')
      const max = params.chainParameter.find(p => p.key === 'getMaxFeeLimit')?.value
      if (!max) throw new Error('getMaxFeeLimit not found in Nile chain parameters')
      const tx = await transfer(payer.address)
      tx.raw_data.fee_limit = max + 1
      const { envelope, txID } = signTransaction(tx, [payer.privateKey])
      return { envelope, account: payer.address, txID }
    } },
  { id: 'F', label: 'duplicate transaction: the client already broadcast it', code: /^DUP_TRANSACTION_ERROR$/,
    build: async (_ctx, _proxy, payer) => {
      const { envelope, txID } = signTransaction(await transfer(payer.address), [payer.privateKey])
      await networkTransport('nile').broadcast(envelope)
      const info = await waitForInfo(txID.slice(2))
      await new Promise(r => setTimeout(r, 3_000)) // let the node index it before the server's broadcast
      expect(info?.status, 'F precondition: the harness broadcast is SUCCESS').toBe('success')
      return { envelope, account: payer.address, txID }
    } },
]

describe('Broadcast rejection (SIT)', () => {
  for (const v of variants) {
    // Automates: TC-SIT-025
    test(`TC-SIT-025 variant ${v.id} server rejects a broadcast the node refuses and consumes nothing: ${v.label}`, async ctx => {
      requires(ctx, { PAYER_PRIVATE_KEY: nile.payer, RECIPIENT_ADDRESS: nile.recipient })
      requiresDistinct(ctx, { payer: nile.payer!.address, recipient: nile.recipient })
      if (v.accounts) requiresNileAccounts(ctx, v.accounts)
      const payer = nile.payer!, recipient = nile.recipient!
      proxy = await startFaultProxy(networks.nile.fullHost, env.tronProApiKey)
      server = await startServer({ network: 'nile', fullHost: proxy.url, currency: NILE_USDT, recipient, amount: AMOUNT,
        credentialTypes: ['transaction', 'hash'], hashPayer: payer.address })
      const method = createClientMethod({ transport: networkTransport('nile', payer.privateKey), chainId: NILE, currency: NILE_USDT,
        recipients: [recipient], maxAtomicAmount: AMOUNT, credentialTypes: ['transaction'] })

      // Steps 1-2.
      const { response: first, wire, challenge } = await getChallenge(server.resourceUrl, method)
      expect(first.status, 'step 2: status').toBe(402)
      expect.soft(wire!.request.methodDetails.credentialTypes, 'credentialTypes').toContain('transaction')

      // Step 3: the variant transaction as a transaction credential.
      const built = await v.build(ctx, proxy, payer)
      // F: taken after the harness's own transfer, so every party is unchanged by step 3 in every variant.
      const parties: Record<string, string> = { recipient, signer: built.account, ...(built.account !== payer.address ? { payer: payer.address } : {}) }
      const before = await balances(parties)
      const rejected = await sendCredential(server.resourceUrl,
        rawCredential(challenge!, { type: 'transaction', signature: built.envelope }, sourceDid(NILE, built.account)))
      const { problem: step3 } = await expectRejected(rejected, 'verification-failed', wire!.params.id!)
      expect.soft(server.handlerCalls(), 'step 3: resource handler not run').toBe(0)
      expect.soft(tokenDelta(before, await balances(parties)), 'step 3: USDT of recipient and signer unchanged')
        .toEqual(Object.fromEntries(Object.keys(parties).map(k => [k, 0n])))

      // Step 4: the server broadcast it and Nile refused it with the variant's code.
      const log = proxy.broadcasts.find(b => b.txID?.toLowerCase() === built.txID.slice(2).toLowerCase()) ?? proxy.broadcasts[0]
      expect(log, `step 4: the server broadcast the transaction; it did not, the SDK rejected it first (${step3.detail ?? ''})`).toBeDefined()
      expect.soft(log?.result, 'step 4: Nile refused the broadcast').not.toBe(true)
      expect.soft(log?.code ?? '', `step 4: Nile's answer (${log?.message ?? ''})`).toMatch(v.code)

      // Step 5: corrected credential for the same challenge, with every fault turned off.
      proxy.faults.account = undefined; proxy.faults.refBlockHash = undefined; proxy.faults.holdBroadcastUntil = undefined
      const corrected = v.id === 'F'
        ? rawCredential(challenge!, { type: 'hash', hash: built.txID.slice(2) }, sourceDid(NILE, payer.address))
        : await method.createCredential({ challenge: challenge! })
      const beforeFix = await balances({ payer: payer.address, recipient })
      const response = await sendCredential(server.resourceUrl, corrected)
      expect(response.status, 'step 5: 200 (the challenge was not consumed)').toBe(200)
      const { txId } = expectReceipt(response, wire!.params.id!)
      expect.soft(server.handlerCalls(), 'step 5: resource handler ran once').toBe(1)
      if (v.id === 'F') {
        expect.soft(txId, 'step 5: receipt reference = the duplicate txID (not consumed)').toBe(built.txID.slice(2).toLowerCase())
        expect.soft(tokenDelta(beforeFix, await balances({ payer: payer.address, recipient })), 'step 5: no further transfer')
          .toEqual({ payer: 0n, recipient: 0n })
      } else {
        expect.soft(tokenDelta(beforeFix, await balances({ payer: payer.address, recipient })), 'step 5: USDT changes')
          .toEqual({ payer: -BigInt(AMOUNT), recipient: BigInt(AMOUNT) })
      }
    }, 240_000)
  }
})
