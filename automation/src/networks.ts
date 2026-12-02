// Network facts and test environment. Values come from automation/.env (see .env.example);
// defaults are public endpoints, so the unpaid-request cases run without any wallet.

export type NetworkName = 'nile' | 'shasta' | 'mainnet'

export const networks = {
  nile: { chainId: 3448148188, fullHost: process.env.NILE_FULL_HOST || 'https://nile.trongrid.io' },
  shasta: { chainId: 2494104990, fullHost: process.env.SHASTA_FULL_HOST || 'https://api.shasta.trongrid.io' },
  mainnet: { chainId: 728126428, fullHost: process.env.MAINNET_FULL_HOST || 'https://api.trongrid.io' },
} as const satisfies Record<NetworkName, { chainId: number; fullHost: string }>

/** Nile USDT test token (6 decimals). */
export const NILE_USDT = process.env.NILE_USDT || 'TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf'
/** Mainnet USDT (6 decimals). */
export const MAINNET_USDT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'
/** Canonical Permit2 deployments named in the test cases. */
export const PERMIT2 = { nile: 'TEetQ5ohtKF5eAF9ec6jbvdTzcLDsB6jTs', mainnet: 'TTJxU3P8rHycAyFY4kVtGNfmnMH4ezcuM9' } as const

const value = (name: string) => process.env[name] || undefined

export const env = {
  tronProApiKey: value('TRON_PRO_API_KEY'),
  // Nile wallets for paid SIT cases.
  payerPrivateKey: value('PAYER_PRIVATE_KEY'),
  relayerPrivateKey: value('RELAYER_PRIVATE_KEY'),
  recipientAddress: value('RECIPIENT_ADDRESS'),
  /** Split recipient (account B) for TC-SIT-010..013. */
  splitRecipientAddress: value('SPLIT_RECIPIENT_ADDRESS'),
  /** TRC-3009 token (USDC clone with transferWithAuthorization) for TC-SIT-011, and its EIP-712 domain. */
  eip3009Token: value('NILE_EIP3009_TOKEN'),
  eip3009Name: value('NILE_EIP3009_NAME'),
  eip3009Version: value('NILE_EIP3009_VERSION'),
  // Mainnet (TC-SIT-008 spends real funds; runs only with ALLOW_MAINNET_SPEND=1).
  allowMainnetSpend: process.env.ALLOW_MAINNET_SPEND === '1',
  mainnetPayerPrivateKey: value('MAINNET_PAYER_PRIVATE_KEY'),
  mainnetRelayerPrivateKey: value('MAINNET_RELAYER_PRIVATE_KEY'),
  mainnetRecipientAddress: value('MAINNET_RECIPIENT_ADDRESS'),
}
