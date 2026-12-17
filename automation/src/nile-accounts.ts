// Nile accounts created by scripts/nile_setup.py for the permission cases (TC-SIT-023, TC-SIT-024):
// multi-signature, rotated key, active permissions, short balance or allowance. The keys live in
// .nile-accounts.json (git-ignored), never in the test code.
import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import type { TestContext } from 'vitest'

export type NileAccount = { address: string; purpose: string; keys: Record<string, { address: string; private_key: string }> }

const ROOT = resolve(import.meta.dirname, '..')
const file = () => {
  const configured = process.env.NILE_ACCOUNTS_FILE || '.nile-accounts.json'
  return isAbsolute(configured) ? configured : resolve(ROOT, configured)
}

export function nileAccounts(): Record<string, NileAccount> | undefined {
  if (!existsSync(file())) return undefined
  return JSON.parse(readFileSync(file(), 'utf8')).accounts
}

/** The named accounts, or skip the test when the accounts file or an account is missing. */
export function requiresNileAccounts(ctx: TestContext, names: string[]): Record<string, NileAccount> {
  const accounts = nileAccounts()
  const missing = names.filter(n => !accounts?.[n])
  if (missing.length) ctx.skip(`missing Nile accounts ${missing.join(', ')}: run .venv/bin/python scripts/nile_setup.py apply`)
  return accounts!
}

/** Private key (64 hex) of an account key by label, e.g. key(accounts.M, 'K1'). */
export const key = (account: NileAccount, label: string) => {
  const k = account.keys[label]
  if (!k) throw new Error(`Account ${account.address} has no key ${label}.`)
  return k.private_key
}
