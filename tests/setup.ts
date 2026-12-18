import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll } from 'vitest'
import { hostPlatform, keepsRealHome, makeTestHome } from './test-home'

if (!keepsRealHome(process.env)) {
  const home = mkdtempSync(join(tmpdir(), 'molylab-test-home-'))
  Object.assign(process.env, makeTestHome(home, hostPlatform), {
    MOLY_HOME: join(home, 'molylab')
  })
  afterAll(() => rmSync(home, { recursive: true, force: true }))
}
