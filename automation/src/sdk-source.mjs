// Which SDK build the tests run against.
//
// sdk.source.json (committed) names the source:
//   { "kind": "git",   "repo": "owner/name", "ref": "<40-character commit>" }
//   { "kind": "npm",   "version": "0.2.0" }                 (any npm version or dist-tag)
//   { "kind": "local", "path": "../../tron-mpp-sdk" }        (relative to automation/)
//
// `npm run sdk:sync` installs that source and writes a stamp next to it in node_modules.
// The Vitest global setup compares the stamp with sdk.source.json and stops the run when they differ.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const PACKAGE = '@trondao/tron-mpp-sdk'
export const SOURCE_FILE = resolve(ROOT, 'sdk.source.json')
export const STAMP_FILE = resolve(ROOT, 'node_modules', '.tron-mpp-sdk-source.json')
const INSTALLED = resolve(ROOT, 'node_modules', PACKAGE)

const readJson = path => existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : undefined

export function readSource() {
  const source = readJson(SOURCE_FILE)
  if (!source) throw new Error(`Missing ${SOURCE_FILE}.`)
  return validateSource(source)
}

export function validateSource(source) {
  if (source.kind === 'git') {
    if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(source.repo ?? '')) throw new Error('sdk.source.json: invalid "repo".')
    if (!/^[0-9a-f]{40}$/.test(source.ref ?? '')) throw new Error('sdk.source.json: "ref" must be a full 40-character commit hash.')
  } else if (source.kind === 'npm') {
    if (!/^[A-Za-z0-9.^~<>=*_-]+$/.test(source.version ?? '')) throw new Error('sdk.source.json: invalid "version".')
  } else if (source.kind === 'local') {
    if (typeof source.path !== 'string' || !source.path) throw new Error('sdk.source.json: missing "path".')
  } else {
    throw new Error('sdk.source.json: "kind" must be git, npm or local.')
  }
  if (source.buildEnv !== undefined && (typeof source.buildEnv !== 'object' ||
      Object.entries(source.buildEnv).some(([k, v]) => !/^[A-Z0-9_]+$/.test(k) || typeof v !== 'string' || /[\r\n]/.test(v)))) {
    throw new Error('sdk.source.json: "buildEnv" must map NAME to single-line strings.')
  }
  return source
}

export function describeSource(source) {
  if (source.kind === 'git') return `git ${source.repo}@${source.ref}`
  if (source.kind === 'npm') return `npm ${PACKAGE}@${source.version}`
  return `local ${source.path}`
}

/** What is installed now, as recorded by the last sync. */
export function installedInfo() {
  const stamp = readJson(STAMP_FILE)
  const pkg = readJson(resolve(INSTALLED, 'package.json'))
  return {
    package: PACKAGE,
    installed: Boolean(pkg),
    version: pkg?.version ?? null,
    built: existsSync(resolve(INSTALLED, 'dist', 'index.js')),
    source: stamp?.source ?? null,
    syncedAt: stamp?.syncedAt ?? null,
  }
}

/** Throws when the installed SDK is missing, unbuilt or not the one sdk.source.json names. */
export function verifyInstalled() {
  const source = readSource()
  const info = installedInfo()
  const fix = 'Run `npm run sdk:sync`.'
  if (!info.installed || !info.built) throw new Error(`The SDK is not installed or not built. ${fix}`)
  if (!info.source || JSON.stringify(info.source) !== JSON.stringify(source)) {
    throw new Error(`Installed SDK (${info.source ? describeSource(info.source) : 'unknown'}) differs from sdk.source.json (${describeSource(source)}). ${fix}`)
  }
  return { ...info, description: describeSource(source) }
}
