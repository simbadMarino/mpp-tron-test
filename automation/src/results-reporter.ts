// Vitest reporter that writes the outcome of every test that ran to reports/results/run_<timestamp>.json,
// whether or not tracing is on. tools/trace.py reads these files for the "last result" columns of
// traceability.md. Tests left out by a name filter (-t, npm run tc / prio) are not recorded, so a
// partial run does not overwrite the last result of the cases it did not run.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import type { Reporter, TestModule } from 'vitest/node'

const ROOT = resolve(import.meta.dirname, '..')

export type ResultRecord = { name: string; file: string; state: 'passed' | 'failed' | 'skipped'; note?: string }
export type ResultsFile = { started: string; finished: string; sdk: string; tests: ResultRecord[] }

export default class ResultsReporter implements Reporter {
  private started = new Date().toISOString()

  onTestRunStart() {
    this.started = new Date().toISOString()
  }

  onTestRunEnd(testModules: ReadonlyArray<TestModule>) {
    const tests: ResultRecord[] = []
    for (const module of testModules) {
      for (const test of module.children.allTests()) {
        if (test.options.mode === 'skip' || test.options.mode === 'todo') continue // filtered out, not run
        const result = test.result()
        if (result.state === 'pending') continue
        const note = result.state === 'skipped' ? result.note : undefined
        tests.push({ name: test.fullName, file: relative(ROOT, module.moduleId), state: result.state, ...(note ? { note } : {}) })
      }
    }
    if (!tests.length) return
    const info = resolve(ROOT, 'reports', 'sdk-under-test.json')
    const sdk = existsSync(info) ? String(JSON.parse(readFileSync(info, 'utf8')).description ?? '') : ''
    const dir = resolve(ROOT, 'reports', 'results')
    mkdirSync(dir, { recursive: true })
    const finished = new Date().toISOString()
    const file: ResultsFile = { started: this.started, finished, sdk, tests }
    writeFileSync(resolve(dir, `run_${finished.replace(/[:.]/g, '-')}.json`), JSON.stringify(file, null, 2) + '\n')
  }
}
