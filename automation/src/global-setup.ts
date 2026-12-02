// Runs once per test run: stop when the installed SDK is not the one sdk.source.json names,
// record which build was tested next to the reports, and open the run's trace log when MPP_TRACE is set.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import type { TestProject } from 'vitest/node'
// Plain ESM helper shared with scripts/sdk.mjs.
import { ROOT, verifyInstalled } from './sdk-source.mjs'
import { createRunLog, finishRunLog, tracingEnabled } from './trace.js'

declare module 'vitest' {
  export interface ProvidedContext {
    /** Path of this run's trace log, or '' when tracing is off. */
    traceLog: string
  }
}

export default function setup(project: TestProject) {
  const envFile = resolve(ROOT, '.env')
  if (existsSync(envFile)) process.loadEnvFile(envFile) // so MPP_TRACE in .env is seen here too

  const info = verifyInstalled()
  const sdk = `${info.description} (version ${info.version}, synced ${info.syncedAt})`
  console.log(`\nSDK under test: ${sdk}\n`)
  mkdirSync(resolve(ROOT, 'reports'), { recursive: true })
  writeFileSync(resolve(ROOT, 'reports', 'sdk-under-test.json'), JSON.stringify(info, null, 2) + '\n')

  const log = tracingEnabled() ? createRunLog({ sdk, command: process.argv.slice(1).map(a => relative(ROOT, a) || a).join(' ') }) : ''
  project.provide('traceLog', log)
  return async () => {
    if (!log) return
    console.log(`\nTrace report: ${await finishRunLog(log)}`)
  }
}
