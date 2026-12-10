// Run the automated tests of the manual test cases with the given priorities.
//   node scripts/prio.mjs P1            -> the regression set (npm run test:regression)
//   node scripts/prio.mjs P1 P2         -> several priorities
//   node scripts/prio.mjs P1 -- tests/st -> extra arguments after "--" go to vitest (e.g. only the ST folder)
// The priority lives only in the manual test cases (tests/*.md, "Priority:" line under the TC heading);
// this script turns it into the same test-name filter npm run tc uses. Variants share their case's ID.
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const ROOT = resolve(import.meta.dirname, '..', '..')
const args = process.argv.slice(2)
const split = args.indexOf('--')
const wanted = new Set((split < 0 ? args : args.slice(0, split)).map(p => p.toUpperCase()))
const extra = split < 0 ? [] : args.slice(split + 1)
if (!wanted.size || [...wanted].some(p => !/^P[1-3]$/.test(p))) {
  console.error('Usage: node scripts/prio.mjs P1 [P2 P3] [-- vitest arguments]')
  process.exit(2)
}

const ids = []
const missing = []
for (const name of readdirSync(resolve(ROOT, 'tests'))) {
  if (!name.endsWith('.md') || name.startsWith('_')) continue
  let current
  for (const line of readFileSync(resolve(ROOT, 'tests', name), 'utf8').split('\n')) {
    const heading = line.match(/^## (TC-(?:[A-Za-z]+-)*\d+)\b/)
    if (heading) { current = heading[1]; missing.push(current); continue }
    const priority = line.match(/^Priority:\s*(P[1-3])\b/)
    if (priority && current) {
      missing.splice(missing.indexOf(current), 1)
      if (wanted.has(priority[1])) ids.push(current)
      current = undefined
    }
  }
}
if (missing.length) console.warn(`Test cases without a Priority line (not run): ${missing.join(', ')}`)
if (!ids.length) {
  console.error(`No test case has priority ${[...wanted].join(' or ')}.`)
  process.exit(1)
}
console.log(`Priority ${[...wanted].join(', ')}: ${ids.length} test cases\n${ids.join(' ')}\n`)
const pattern = `(${ids.join('|')})(?![0-9])`
const folders = extra.some(a => a.startsWith('tests/')) ? [] : ['tests/st', 'tests/sit']
const run = spawnSync('npx', ['vitest', 'run', ...folders, ...extra, '-t', pattern], { stdio: 'inherit', cwd: resolve(ROOT, 'automation') })
process.exit(run.status ?? 1)
