import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    setupFiles: ['src/setup-env.ts', 'src/trace-setup.ts', 'src/sit-setup.ts'],
    globalSetup: ['src/global-setup.ts'],
    // SIT cases share wallets and on-chain state, so files and tests run one at a time. Every test sets
    // up its own preconditions, so the order of files and tests does not matter; the trace report lists
    // results by test case ID. Run one case with: npm run tc -- TC-SIT-013
    fileParallelism: false,
    sequence: { concurrent: false },
    testTimeout: Number(process.env.TEST_TIMEOUT_MS ?? 120_000),
    // results-reporter writes reports/results/run_<timestamp>.json, read by tools/trace.py for the last result.
    reporters: process.env.CI ? ['default', 'junit', './src/results-reporter.ts'] : ['default', './src/results-reporter.ts'],
    outputFile: { junit: 'reports/junit.xml' },
  },
})
