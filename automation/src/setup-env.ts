// Loaded before every test file: read automation/.env when present.
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

const file = resolve(import.meta.dirname, '..', '.env')
if (existsSync(file)) process.loadEnvFile(file)
