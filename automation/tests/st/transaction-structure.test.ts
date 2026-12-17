// ST: transaction structure is checked before broadcast (SYS-402, SYS-701). No network, no funds.
// Manual test case: ../../../tests/TC-ST-TRON-method.md (TC-ST-023)
import { afterEach, describe, expect, test } from 'vitest'
import { encodeFunctionData, parseAbi, type Hex } from 'viem'
import { startServer, type TestServer } from '../../src/server.js'
import { getRawChallenge, rawCredential, sourceDid } from '../../src/client.js'
import { chainId, payer, payerKey, recipient, simulatedTransport, testAddress, token } from '../../src/sim.js'
import { paymentChallenges, problem, problemType, receipt } from '../../src/wire.js'
import { toBase58Address } from '../../src/sdk.js'
import { hex41, signTransaction, triggerTransaction, type SignOptions, type TxJson } from '../../src/tx.js'

const servers: TestServer[] = []
afterEach(async () => { await Promise.all(servers.splice(0).map(s => s.close())) })

const AMOUNT = 1_000_000n
const SOURCE = sourceDid(chainId, toBase58Address(payer))
const tokenAbi = parseAbi(['function transfer(address,uint256)', 'function approve(address,uint256)'])
const transfer = (to: string = recipient, amount = AMOUNT) => encodeFunctionData({ abi: tokenAbi, functionName: 'transfer', args: [to as Hex, amount] })
const valueOf = (tx: TxJson) => tx.raw_data.contract[0]!.parameter.value

/** [variant, label, expected problem type, change to the valid transfer, signing options] */
const variants: Array<[string, string, string, (tx: TxJson) => void, SignOptions?]> = [
  ['A', 'payer signed a hash other than SHA-256(raw_data)', 'verification-failed', () => {}, { signHash: `0x${'ab'.repeat(32)}` }],
  ['B', 'two TriggerSmartContract contracts', 'verification-failed', () => {}, { extraContracts: 1 }],
  ['C', 'one contract of another type (TransferContract)', 'verification-failed', tx => {
    tx.raw_data.contract[0] = { type: 'TransferContract', parameter: { type_url: 'type.googleapis.com/protocol.TransferContract',
      value: { owner_address: hex41(payer), to_address: hex41(recipient), amount: 1_000_000 } } }
  }],
  ['D', 'contract_address is another TRC-20 token', 'verification-failed', tx => { valueOf(tx).contract_address = hex41(testAddress('8')) }],
  ['E', 'call_value = 1', 'verification-failed', tx => { valueOf(tx).call_value = 1 }],
  ['F', 'call_token_value = 1 with a token_id (TRC-10 value)', 'verification-failed', tx => { Object.assign(valueOf(tx), { call_token_value: 1, token_id: 1000001 }) }],
  ['G', 'selector is approve (095ea7b3), not transfer', 'verification-failed',
    tx => { valueOf(tx).data = encodeFunctionData({ abi: tokenAbi, functionName: 'approve', args: [recipient as Hex, AMOUNT] }).slice(2) }],
  ['H', 'transfer to an address that is not the recipient', 'verification-failed', tx => { valueOf(tx).data = transfer(testAddress('7')).slice(2) }],
  ['I', 'amount one base unit above the challenge amount', 'verification-failed', tx => { valueOf(tx).data = transfer(recipient, AMOUNT + 1n).slice(2) }],
  ['J', 'amount one base unit below the challenge amount', 'payment-insufficient', tx => { valueOf(tx).data = transfer(recipient, AMOUNT - 1n).slice(2) }],
  ['K', '32 zero bytes appended to the calldata', 'verification-failed', tx => { valueOf(tx).data = `${transfer().slice(2)}${'0'.repeat(64)}` }],
  ['L', 'expiration one second in the past', 'payment-expired', tx => { tx.raw_data.expiration = Date.now() - 1_000 }],
]

async function setup() {
  const sim = simulatedTransport()
  const server = await startServer({ transport: sim.transport, currency: token, recipient, amount: AMOUNT.toString(),
    confirmation: { timeoutMs: 50, pollIntervalMs: 1 } })
  servers.push(server)
  return { sim, server }
}

/** Steps 1-2: a challenge, then the variant transaction (signed by the payer) sent as a transaction credential. */
async function pay(server: TestServer, change: (tx: TxJson) => void, options?: SignOptions) {
  const { challenge } = await getRawChallenge(server.resourceUrl)
  const tx = triggerTransaction(payer, token, transfer())
  change(tx)
  const { envelope } = signTransaction(tx, [payerKey], options)
  return fetch(server.resourceUrl, { headers: { authorization: rawCredential(challenge!, { type: 'transaction', signature: envelope }, SOURCE) } })
}

describe('Transaction structure is checked before broadcast (ST)', () => {
  for (const [variant, label, type, change, options] of variants) {
    // Automates: TC-ST-023
    test(`TC-ST-023 variant ${variant} ${label}: 402 ${type}, nothing broadcast`, async () => {
      const { sim, server } = await setup()
      const response = await pay(server, change, options)
      const p = await problem(response)
      expect.soft(response.status, 'step 3: 402').toBe(402)
      expect.soft(p.type, `step 3: problem type ${type} (detail: ${p.detail})`).toBe(problemType(type))
      expect.soft(paymentChallenges(response).length, 'step 3: fresh Payment challenge').toBe(1)
      expect.soft(receipt(response), 'step 3: no Payment-Receipt').toBeUndefined()
      expect.soft(sim.counters.broadcasts, 'step 3: nothing broadcast').toBe(0)
    })
  }

  // Automates: TC-ST-023
  test('TC-ST-023 variant M the valid transaction is accepted (control)', async () => {
    const { sim, server } = await setup()
    const response = await pay(server, () => {})
    expect.soft(response.status, 'step 3: 200').toBe(200)
    expect.soft(receipt(response)?.status, 'step 3: Payment-Receipt').toBe('success')
    expect.soft(sim.counters.broadcasts, 'step 3: broadcast once').toBe(1)
  })
})
