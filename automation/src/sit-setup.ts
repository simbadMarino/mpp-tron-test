// Loaded before every test file. For SIT cases (tests/sit), skips each test when the Nile recipient is
// the server fee payer (relayer / Permit2 spender) account: with one address the tests cannot tell a
// payment to the recipient from one to the relayer. Mainnet cases check their own pair in their flow.
import { beforeEach } from 'vitest'
import { nile } from './wallets.js'
import { base58 } from './sit.js'

beforeEach(context => {
  const file = context.task.file?.filepath ?? ''
  if (!/[\\/]tests[\\/]sit[\\/]/.test(file)) return
  const recipient = nile.recipient, relayer = nile.relayer?.address
  if (recipient && relayer && base58(recipient) === base58(relayer))
    context.skip(`precondition: RECIPIENT_ADDRESS must differ from the RELAYER_PRIVATE_KEY account (both ${relayer})`)
})
