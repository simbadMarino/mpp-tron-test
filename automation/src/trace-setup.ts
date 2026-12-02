// Loaded before every test file. With MPP_TRACE set, records each test and appends its section to
// the run log the global setup created (reports/trace/run_<timestamp>.md). See src/trace.ts.
import { beforeEach, inject } from 'vitest'
import { beginSession, endSession, installFetchTrace, tracingEnabled } from './trace.js'

const logPath = inject('traceLog')

if (tracingEnabled() && logPath) {
  installFetchTrace()
  beforeEach(context => {
    const task = context.task
    beginSession(task.fullName ?? task.name, task.file?.name ?? '')
    context.onTestFinished(finished => {
      const result = finished.task.result
      endSession(logPath, {
        state: result?.state ?? 'unknown',
        note: (result as { note?: string } | undefined)?.note,
        errors: (result?.errors ?? []).map(e => ({ message: e.message, ...(e.diff ? { diff: e.diff } : {}) })),
      })
    })
  })
}
