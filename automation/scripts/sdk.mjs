#!/usr/bin/env node
// Choose and install the SDK under test.
//
//   npm run sdk:use -- git <40-char commit> [owner/repo]   (default repo aziz1975/tron-mpp-sdk)
//   npm run sdk:use -- npm <version-or-tag>
//   npm run sdk:use -- local <path>                        (relative to automation/)
//   npm run sdk:sync      install what sdk.source.json names (after npm ci, or after switching)
//   npm run sdk:info      show what is installed
//
// git and local sources are built and packed into a tarball, then installed without saving,
// so the SDK resolves mppx, tronweb and viem from this package (one copy of each) and
// package.json stays independent of the source. sdk.source.json is the committed record.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { PACKAGE, ROOT, SOURCE_FILE, STAMP_FILE, describeSource, installedInfo, readSource, validateSource } from '../src/sdk-source.mjs'

const DEFAULT_REPO = 'aziz1975/tron-mpp-sdk'
const CACHE = resolve(ROOT, '.sdk')
const run = (cmd, args, cwd = ROOT) => execFileSync(cmd, args, { cwd, stdio: 'inherit' })

/** Build a checkout and pack it; returns the tarball path. */
function buildAndPack(dir, buildEnv, overwriteEnv) {
  // The SDK embeds its session escrow addresses at build time from its own .env.
  const envFile = resolve(dir, '.env')
  if (buildEnv && (overwriteEnv || !existsSync(envFile))) {
    writeFileSync(envFile, Object.entries(buildEnv).map(([k, v]) => `${k}=${v}`).join('\n') + '\n')
  } else if (buildEnv) {
    console.warn(`Using the existing ${envFile}; buildEnv in sdk.source.json is ignored for this local checkout.`)
  }
  run('npm', ['ci', '--ignore-scripts'], dir)
  run('npm', ['run', 'build'], dir)
  const out = resolve(dir, '.pack')
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out)
  run('npm', ['pack', '--ignore-scripts', '--pack-destination', out], dir)
  const tarball = readdirSync(out).find(f => f.endsWith('.tgz'))
  if (!tarball) throw new Error('npm pack produced no tarball.')
  return resolve(out, tarball)
}

function sync() {
  const source = readSource()
  console.log(`Installing SDK from ${describeSource(source)}`)
  let spec
  if (source.kind === 'npm') {
    spec = `${PACKAGE}@${source.version}`
  } else if (source.kind === 'git') {
    const dir = resolve(CACHE, `${source.repo.replace('/', '-')}-${source.ref}`)
    if (!existsSync(resolve(dir, 'package.json'))) {
      rmSync(dir, { recursive: true, force: true })
      mkdirSync(dir, { recursive: true })
      run('git', ['init', '-q'], dir)
      run('git', ['remote', 'add', 'origin', `https://github.com/${source.repo}.git`], dir)
      run('git', ['fetch', '-q', '--depth', '1', 'origin', source.ref], dir)
      run('git', ['checkout', '-q', 'FETCH_HEAD'], dir)
    }
    spec = buildAndPack(dir, source.buildEnv, true)
  } else {
    const dir = resolve(ROOT, source.path)
    if (!existsSync(resolve(dir, 'package.json'))) throw new Error(`No package.json at ${dir}.`)
    spec = buildAndPack(dir, source.buildEnv, false)
  }
  run('npm', ['install', '--no-save', spec])
  writeFileSync(STAMP_FILE, JSON.stringify({ source, syncedAt: new Date().toISOString() }, null, 2) + '\n')
  info()
}

function use(args) {
  const [kind, value, repo = DEFAULT_REPO] = args
  // Keep the build inputs of the current source when switching.
  let buildEnv
  try { buildEnv = readSource().buildEnv } catch { buildEnv = undefined }
  let source
  if (kind === 'git') source = { kind, repo, ref: value, ...(buildEnv ? { buildEnv } : {}) }
  else if (kind === 'npm') source = { kind, version: value }
  else if (kind === 'local') source = { kind, path: value, ...(buildEnv ? { buildEnv } : {}) }
  else throw new Error('Usage: npm run sdk:use -- git <commit> [owner/repo] | npm <version> | local <path>')
  validateSource(source)
  writeFileSync(SOURCE_FILE, JSON.stringify(source, null, 2) + '\n')
  sync()
}

function info() {
  console.log(JSON.stringify({ wanted: describeSource(readSource()), ...installedInfo() }, null, 2))
}

const [command, ...args] = process.argv.slice(2)
try {
  if (command === 'sync') sync()
  else if (command === 'use') use(args)
  else if (command === 'info') info()
  else throw new Error('Usage: node scripts/sdk.mjs sync | use ... | info')
} catch (error) {
  console.error(`Error: ${error.message}`)
  process.exit(1)
}
