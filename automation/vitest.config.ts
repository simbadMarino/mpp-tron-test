import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    setupFiles: ['src/setup-env.ts', 'src/trace-setup.ts'],
    globalSetup: ['src/global-setup.ts'],
    // SIT cases share wallets and on-chain state, so files and tests run one at a time. Every test sets
    // up its own preconditions, so the order of files and tests does not matter; the trace report lists
    // results by test case ID. Run one case with: npm run tc -- TC-SIT-013
    fileParallelism: false,
    sequence: { concurrent: false },
    testTimeout: Number(process.env.TEST_TIMEOUT_MS ?? 120_000),
    reporters: process.env.CI ? ['default', 'junit'] : ['default'],
    outputFile: { junit: 'reports/junit.xml' },
  },
})
