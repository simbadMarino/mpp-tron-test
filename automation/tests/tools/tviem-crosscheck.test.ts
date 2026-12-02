// Harness self-check, not a test case: confirms that the tviem-based reader in src/chain.ts returns
// the same values as TronWeb on Nile. Read-only; needs network access, no wallet.
// Run with: npm run test:tools
import { describe, expect, test } from 'vitest'
import { TronWeb } from 'tronweb'
import { reader } from '../../src/chain.js'
import { env, networks, NILE_USDT } from '../../src/networks.js'

const host = networks.nile.fullHost
const headers = env.tronProApiKey ? { 'TRON-PRO-API-KEY': env.tronProApiKey } : undefined
const tronWeb = new TronWeb({ fullHost: host, headers })
const tv = reader('nile')
const TRANSFER = 'ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'

/** Latest confirmed USDT Transfer event on Nile (TronGrid event API). */
async function latestUsdtTransfer() {
  const res = await fetch(`${host}/v1/contracts/${NILE_USDT}/events?event_name=Transfer&only_confirmed=true&limit=1`, { headers })
  const body = (await res.json()) as { data: Array<{ transaction_id: string }> }
  const first = body.data?.[0]
  if (!first) throw new Error('no recent Nile USDT Transfer event found')
  return first.transaction_id
}

describe('tviem reader matches TronWeb on Nile', () => {
  let txId = ''
  let party = ''

  test('transfers() decodes the same Transfer events as TronWeb', async () => {
    txId = await latestUsdtTransfer()
    const ours = await tv.transfers(txId)
    const info = await tronWeb.trx.getTransactionInfo(txId)
    const theirs = (info.log ?? [])
      .filter((l: any) => l.topics?.[0] === TRANSFER)
      .map((l: any) => ({
        token: tronWeb.address.fromHex('41' + l.address),
        from: tronWeb.address.fromHex('41' + l.topics[1].slice(24)),
        to: tronWeb.address.fromHex('41' + l.topics[2].slice(24)),
        value: BigInt('0x' + l.data),
      }))
    expect(ours.length).toBeGreaterThan(0)
    expect(ours).toEqual(theirs)
    party = ours[0]!.from
  })

  test('transactionInfo() agrees with TronWeb on id, block, fee and status', async () => {
    const ours = await tv.transactionInfo('0x' + txId)
    const theirs = await tronWeb.trx.getTransactionInfo(txId)
    expect(ours).not.toBeNull()
    expect(ours!.id).toBe(theirs.id)
    expect(ours!.blockNumber).toBe(BigInt(theirs.blockNumber))
    expect(ours!.fee ?? 0n).toBe(BigInt(theirs.fee ?? 0))
    expect(ours!.status).toBe(theirs.receipt?.result === 'SUCCESS' ? 'success' : 'reverted')
    expect(ours!.energyUsageTotal ?? 0n).toBe(BigInt(theirs.receipt?.energy_usage_total ?? 0))
    expect(ours!.netUsage ?? 0n).toBe(BigInt(theirs.receipt?.net_usage ?? 0))
  })

  test('transactionInfo() returns null for an unknown txID', async () => {
    expect(await tv.transactionInfo('0'.repeat(64))).toBeNull()
  })

  test('trc20Balance() and trxBalanceSun() match TronWeb', async () => {
    const contract = await tronWeb.contract([{ type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ name: 'o', type: 'address' }], outputs: [{ type: 'uint256' }] }], NILE_USDT)
    const [ourToken, theirToken, ourTrx, theirTrx] = await Promise.all([
      tv.trc20Balance(NILE_USDT, party),
      contract.balanceOf(party).call({ from: party }),
      // TRX on a quiet account: the sampled sender is often a faucet whose balance moves between reads.
      tv.trxBalanceSun(NILE_USDT),
      tronWeb.trx.getBalance(NILE_USDT),
    ])
    expect(ourToken).toBe(BigInt(theirToken.toString()))
    expect(ourTrx).toBe(BigInt(theirTrx))
  })

  test('isActivated() and resources() match TronWeb', async () => {
    const fresh = (await tronWeb.createAccount()).address.base58 // never on chain
    const [act, notAct, ours, theirs] = await Promise.all([
      tv.isActivated(party),
      tv.isActivated(fresh),
      tv.resources(party),
      tronWeb.trx.getAccountResources(party),
    ])
    expect(act).toBe(true)
    expect(notAct).toBe(false)
    expect(ours.freeNetLimit).toBe(BigInt(theirs.freeNetLimit ?? 0))
    expect(ours.netLimit).toBe(BigInt(theirs.NetLimit ?? 0))
    expect(ours.energyLimit).toBe(BigInt(theirs.EnergyLimit ?? 0))
  })
})
