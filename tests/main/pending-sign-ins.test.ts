import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  clearPendingSignIn,
  isSignIn,
  tableProcess,
  readPendingSignIn,
  recoverPendingSignIn,
  writePendingSignIn,
  type PendingSignIn,
  type RecoveryDeps
} from '../../src/main/accounts/pending-sign-ins'

import {
  ProcessTableError,
  type ProcessRow,
  type ProcessTable
} from '../../src/main/process/process-table'

vi.mock('electron', () => ({ app: { getPath: () => '/app/data' } }))

const entry: PendingSignIn = { kind: 'codex', dir: '/accounts/codex/new', isNew: true, pid: 4242 }
let sandbox: string
let deps: RecoveryDeps
let stop: () => Promise<void>

beforeEach(async () => {
  sandbox = await mkdtemp(join(tmpdir(), 'moly-pending-'))
  vi.stubEnv('MOLY_USER_DATA', sandbox)
  stop = vi.fn(async () => {})
  deps = {
    isOwned: vi.fn(() => false),
    findProcess: vi.fn(async () => ({ command: 'node /bin/codex login', stop })),
    removeFolder: vi.fn(async () => {})
  }
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(sandbox, { recursive: true, force: true })
})

it('keeps what a sign-in starts until it is cleared', async () => {
  expect(await readPendingSignIn()).toBeNull()
  await writePendingSignIn(entry)
  expect(await readPendingSignIn()).toEqual(entry)
  await clearPendingSignIn()
  expect(await readPendingSignIn()).toBeNull()
})

it('stops the left process group and removes the unregistered folder it made', async () => {
  await writePendingSignIn(entry)
  await recoverPendingSignIn(deps)
  expect(deps.findProcess).toHaveBeenCalledWith(4242)
  expect(stop).toHaveBeenCalledOnce()
  expect(deps.removeFolder).toHaveBeenCalledWith(entry.dir, 'codex')
  expect(await readPendingSignIn()).toBeNull()
})

it('keeps a folder that is registered or that the sign-in did not make', async () => {
  vi.mocked(deps.isOwned).mockReturnValueOnce(true)
  await writePendingSignIn(entry)
  await recoverPendingSignIn(deps)
  await writePendingSignIn({ ...entry, isNew: false })
  await recoverPendingSignIn(deps)
  expect(deps.removeFolder).not.toHaveBeenCalled()
})

it('does not signal a pid that is no longer a sign-in', async () => {
  vi.mocked(deps.findProcess).mockResolvedValueOnce({ command: 'vim notes.txt', stop })
  await writePendingSignIn(entry)
  await recoverPendingSignIn(deps)
  expect(stop).not.toHaveBeenCalled()
  expect(deps.removeFolder).toHaveBeenCalled()
})

it('removes the folder when the sign-in process is gone', async () => {
  vi.mocked(deps.findProcess).mockResolvedValueOnce(null)
  await writePendingSignIn(entry)
  await recoverPendingSignIn(deps)
  expect(stop).not.toHaveBeenCalled()
  expect(deps.removeFolder).toHaveBeenCalled()
  expect(await readPendingSignIn()).toBeNull()
})

it.each([
  [
    '"C:\\Users\\a\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\bin\\Codex.js" LOGIN',
    'codex',
    true
  ],
  ['C:\\Windows\\notepad.exe login.txt', 'claude', false],
  ['node /bin/codex logout', 'codex', false]
] as const)('tells a sign-in command apart: %s', (command, kind, expected) => {
  expect(isSignIn(command, kind)).toBe(expected)
})

const loginRow = { pid: 4242, parentPid: 1, startedAt: 1000, commandLine: 'codex.exe login' }
const tableOf = (...rows: ProcessRow[]): ProcessTable => ({
  rows: new Map(rows.map((row) => [row.pid, row])),
  children: new Map()
})

it('finds a Windows sign-in in the process table and stops exactly that process', async () => {
  const stopTree = vi.fn(async () => {})
  const found = await tableProcess(async () => tableOf(loginRow), stopTree)(4242)
  expect(found?.command).toBe('codex.exe login')
  await found?.stop()
  expect(stopTree).toHaveBeenCalledWith({ pid: 4242, startedAt: 1000, held: false })
})

it.each([
  ['absent', tableOf()],
  ['without a command line', tableOf({ ...loginRow, commandLine: null })]
])('finds no Windows sign-in when its pid is %s', async (_name, table) => {
  expect(await tableProcess(async () => table, vi.fn())(4242)).toBeNull()
})

it('keeps the record when the Windows process table cannot be read', async () => {
  const unreadable = tableProcess(
    () => Promise.reject(new ProcessTableError('unreadable')),
    vi.fn()
  )
  await writePendingSignIn(entry)
  await expect(recoverPendingSignIn({ ...deps, findProcess: unreadable })).rejects.toThrow(
    'unreadable'
  )
  expect(await readPendingSignIn()).toEqual(entry)
})

it('keeps the record when a step fails, so the next launch retries', async () => {
  vi.mocked(deps.removeFolder).mockRejectedValueOnce(new Error('denied'))
  await writePendingSignIn(entry)
  await expect(recoverPendingSignIn(deps)).rejects.toThrow('denied')
  expect(await readPendingSignIn()).toEqual(entry)
})

it('clears a record that is truncated or invalid instead of failing every launch', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await writeFile(join(sandbox, 'pending-sign-in.json'), '{"kind":"cod')
  expect(await readPendingSignIn()).toBeNull()
  await writeFile(join(sandbox, 'pending-sign-in.json'), JSON.stringify({ ...entry, kind: 'x' }))
  expect(await readPendingSignIn()).toBeNull()
  expect(await readdir(sandbox)).toEqual([])
})
