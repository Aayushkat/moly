import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { applyLid, restoreLid } from '../../../src/main/lid/lid-action'
import { lidBackupFile } from '../../../src/main/lid/lid-backup'
import { lidSystem } from '../../../src/main/lid/lid-system'
import { readActiveScheme, readLid, systemPowercfg } from '../../../src/main/lid/powercfg'
import { tEnglish } from '../../../src/renderer/src/strings/t'
import { fakeLidEnv } from '../../fixtures/fake-lid'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'moly-lid-system-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

it("uses Windows' own powercfg and the user's backup unless a test names its own", () => {
  expect(lidSystem({})).toEqual({ run: systemPowercfg, backupFile: lidBackupFile() })
})

it.each([
  ['not JSON', 'powercfg.exe'],
  ['no program', JSON.stringify({ powercfg: [], backupFile: 'backup.json' })],
  ['no backup file', JSON.stringify({ powercfg: ['node', 'fake.mjs'] })]
])('refuses a test override with %s', (_, raw) => {
  expect(() => lidSystem({ MOLY_TEST_LID: raw })).toThrow(tEnglish('errors.lidTestOverride'))
})

it("changes and puts back the e2e fake's lid, never the system's", () => {
  const lid = lidSystem({ MOLY_TEST_LID: fakeLidEnv(dir) })
  const scheme = readActiveScheme(lid.run)

  expect(applyLid(lid, 'battery', 1234)).toMatchObject({ kind: 'applied' })
  expect(lid.backupFile).toBe(join(dir, 'lid-action-backup.json'))
  expect(JSON.parse(readFileSync(lid.backupFile, 'utf8'))).toMatchObject({
    original: { ac: 1, dc: 1 }
  })
  expect(readLid(lid.run, scheme)).toEqual({ ac: 0, dc: 0 })

  expect(restoreLid(lid)?.restored).toEqual({ ac: 1, dc: 1 })
  expect(readLid(lid.run, scheme)).toEqual({ ac: 1, dc: 1 })
  expect(existsSync(lid.backupFile)).toBe(false)
})
