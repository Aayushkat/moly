import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { applyLid, restoreLid, type LidDeps } from '../../../src/main/lid/lid-action'
import { lidBackupFile } from '../../../src/main/lid/lid-backup'
import { parseLidValues, type Powercfg } from '../../../src/main/lid/powercfg'
import { tEnglish } from '../../../src/renderer/src/strings/t'
import { BALANCED, fakeWindows, HIBERNATE, HIGH, SLEEP } from './fake-windows'

// `powercfg /q <scheme> SUB_BUTTONS LIDACTION` in full, on Windows in Russian.
const RUSSIAN_QUERY = [
  `GUID схемы питания: ${BALANCED}  (Сбалансированная)`,
  '  GUID подгруппы: 4f971e89-eebd-4455-a8de-9e59040e7347  (Кнопки питания и крышка)',
  '    Псевдоним GUID: SUB_BUTTONS',
  '    GUID параметра питания: 5ca83367-6e45-459f-a27b-476b1d01c936  (Действие при закрытии крышки)',
  '      Псевдоним GUID: LIDACTION',
  '      Возможный индекс параметра: 000',
  '      Понятное имя возможного параметра: Действие не требуется',
  '      Возможный индекс параметра: 001',
  '      Понятное имя возможного параметра: Сон',
  '      Возможный индекс параметра: 002',
  '      Понятное имя возможного параметра: Гибернация',
  '      Возможный индекс параметра: 003',
  '      Понятное имя возможного параметра: Завершение работы',
  '    Индекс текущей настройки питания от сети: 0x00000001',
  '    Индекс текущей настройки питания от батареи: 0x00000002',
  ''
].join('\r\n')

let folder: string
let backupFile: string
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'moly-lid-'))
  backupFile = join(folder, 'Moly Lab', 'lid-action-backup.json')
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

const writes = (calls: string[][]): string[][] =>
  calls.filter(([command]) => command?.startsWith('/set'))

it('reads the lid action by its hex values whatever language Windows prints in', () => {
  for (const language of ['en', 'ru'] as const) {
    const windows = fakeWindows({ language })
    windows.schemes.set(BALANCED, { ac: HIBERNATE, dc: SLEEP })
    expect(parseLidValues(windows.run(['/q', BALANCED]))).toEqual({ ac: HIBERNATE, dc: SLEEP })
  }
  expect(parseLidValues(RUSSIAN_QUERY)).toEqual({ ac: SLEEP, dc: HIBERNATE })
  expect(() => parseLidValues('Отказано в доступе.')).toThrow(
    tEnglish('errors.lidOutputUnreadable')
  )
})

it('keeps one backup per Windows user in the profile Windows records, not Moly’s data folder', () => {
  expect(lidBackupFile('C:\\Users\\ada')).toBe(
    'C:\\Users\\ada\\AppData\\Local\\Moly Lab\\lid-action-backup.json'
  )
})

it('sets only the adapter value for "adapter", backs up first and applies the scheme again', () => {
  const windows = fakeWindows({ language: 'ru' })
  const deps: LidDeps = { run: windows.run, backupFile }

  expect(applyLid(deps, 'adapter', 4242)).toMatchObject({ kind: 'applied' })

  expect(windows.schemes.get(BALANCED)).toEqual({ ac: 0, dc: SLEEP })
  expect(writes(windows.calls)).toEqual([
    ['/setacvalueindex', BALANCED, 'SUB_BUTTONS', 'LIDACTION', '0'],
    ['/setactive', BALANCED]
  ])
  expect(JSON.parse(readFileSync(backupFile, 'utf8'))).toEqual({
    scheme: BALANCED,
    original: { ac: SLEEP, dc: SLEEP },
    set: { ac: 0 },
    pid: 4242
  })
})

it('sets both values for "battery too" and puts both back when the hold ends', () => {
  const windows = fakeWindows()
  const deps: LidDeps = { run: windows.run, backupFile }
  applyLid(deps, 'battery', 1)
  expect(windows.schemes.get(BALANCED)).toEqual({ ac: 0, dc: 0 })

  expect(restoreLid(deps)?.restored).toEqual({ ac: SLEEP, dc: SLEEP })

  expect(windows.schemes.get(BALANCED)).toEqual({ ac: SLEEP, dc: SLEEP })
  expect(windows.calls.at(-1)).toEqual(['/setactive', BALANCED])
  expect(restoreLid(deps)).toBeNull()
})

it('never replaces a backup that exists, and writes nothing while it does', () => {
  const windows = fakeWindows()
  const deps: LidDeps = { run: windows.run, backupFile }
  applyLid(deps, 'adapter', 1)
  const first = readFileSync(backupFile, 'utf8')
  windows.calls.length = 0

  expect(applyLid(deps, 'battery', 2)).toMatchObject({ kind: 'backup-exists', backup: { pid: 1 } })

  expect(readFileSync(backupFile, 'utf8')).toBe(first)
  expect(windows.calls).toEqual([])
})

it('leaves a value the user changed by hand while Moly held it', () => {
  const windows = fakeWindows()
  const deps: LidDeps = { run: windows.run, backupFile }
  applyLid(deps, 'battery', 1)
  windows.schemes.set(BALANCED, { ac: HIBERNATE, dc: 0 })

  expect(restoreLid(deps)?.restored).toEqual({ dc: SLEEP })

  expect(windows.schemes.get(BALANCED)).toEqual({ ac: HIBERNATE, dc: SLEEP })
})

it('restores into the scheme it changed, without making it active again', () => {
  const windows = fakeWindows()
  const deps: LidDeps = { run: windows.run, backupFile }
  applyLid(deps, 'adapter', 1)
  windows.active.scheme = HIGH
  windows.calls.length = 0

  restoreLid(deps)

  expect(windows.schemes.get(BALANCED)).toEqual({ ac: SLEEP, dc: SLEEP })
  expect(windows.schemes.get(HIGH)).toEqual({ ac: HIBERNATE, dc: SLEEP })
  expect(writes(windows.calls)).toEqual([
    ['/setacvalueindex', BALANCED, 'SUB_BUTTONS', 'LIDACTION', String(SLEEP)]
  ])
})

it('drops a backup whose scheme was deleted since, writing nothing', () => {
  const windows = fakeWindows()
  const deps: LidDeps = { run: windows.run, backupFile }
  applyLid(deps, 'adapter', 1)
  windows.schemes.delete(BALANCED)
  windows.calls.length = 0

  expect(restoreLid(deps)?.restored).toEqual({})

  expect(writes(windows.calls)).toEqual([])
  expect(restoreLid(deps)).toBeNull()
})

it('reports a refusal when Windows keeps its value but exits 0, and puts back what did change', () => {
  const windows = fakeWindows({ locked: ['dc'] })
  const deps: LidDeps = { run: windows.run, backupFile }

  expect(applyLid(deps, 'battery', 1)).toEqual({ kind: 'refused', sources: ['dc'] })

  expect(windows.schemes.get(BALANCED)).toEqual({ ac: SLEEP, dc: SLEEP })
  expect(restoreLid(deps)).toBeNull()
})

it('puts back what changed when a write fails, and reports the failure', () => {
  const windows = fakeWindows()
  const run: Powercfg = (args) => {
    if (args[0] === '/setactive' && windows.schemes.get(BALANCED)?.ac === 0) {
      throw new Error('powercfg exited with 1')
    }
    return windows.run(args)
  }
  const deps: LidDeps = { run, backupFile }

  expect(() => applyLid(deps, 'adapter', 1)).toThrow('powercfg exited with 1')

  expect(windows.schemes.get(BALANCED)).toEqual({ ac: SLEEP, dc: SLEEP })
  expect(restoreLid(deps)).toBeNull()
})

it('returns the other instance’s backup when it saved one between the check and the write', () => {
  const windows = fakeWindows()
  const other = fakeWindows()
  const run: Powercfg = (args) => {
    if (args[0] === '/q' && !existsSync(backupFile)) {
      applyLid({ run: other.run, backupFile }, 'adapter', 7)
    }
    return windows.run(args)
  }

  expect(applyLid({ run, backupFile }, 'battery', 1)).toMatchObject({
    kind: 'backup-exists',
    backup: { pid: 7 }
  })
  expect(writes(windows.calls)).toEqual([])
})

it('says plainly when the backup name is taken by something it cannot read', () => {
  const windows = fakeWindows()
  mkdirSync(dirname(backupFile), { recursive: true })
  symlinkSync(join(folder, 'missing.json'), backupFile)

  expect(() => applyLid({ run: windows.run, backupFile }, 'adapter', 1)).toThrow(
    tEnglish('errors.lidBackupUnreadable', { path: backupFile })
  )
  expect(writes(windows.calls)).toEqual([])
})

it('says plainly when the backup is empty or cut off, and leaves the lid alone', () => {
  const windows = fakeWindows()
  applyLid({ run: windows.run, backupFile }, 'adapter', 1)
  for (const text of ['', '{"scheme":']) {
    writeFileSync(backupFile, text)
    expect(() => restoreLid({ run: windows.run, backupFile })).toThrow(
      tEnglish('errors.lidBackupUnreadable', { path: backupFile })
    )
  }
  expect(windows.schemes.get(BALANCED)?.ac).toBe(0)
})
