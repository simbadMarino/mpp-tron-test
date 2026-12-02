import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    setupFiles: ['src/setup-env.ts', 'src/trace-setup.ts'],
    globalSetup: ['src/global-setup.ts'],
    // SIT cases share wallets and on-chain state, so files and tests run one at a time.
    fileParallelism: false,
    sequence: { concurrent: false },
    testTimeout: Number(process.env.TEST_TIMEOUT_MS ?? 120_000),
    reporters: process.env.CI ? ['default', 'junit'] : ['default'],
    outputFile: { junit: 'reports/junit.xml' },
  },
})
