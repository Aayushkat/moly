import { afterEach, expect, it, vi, type Mock } from 'vitest'
import { t } from '../../src/renderer/src/strings/t'
import {
  ProcessTableError,
  type ProcessRow,
  type ProcessTable
} from '../../src/main/process/process-table'
import {
  planTreeStop,
  stopWindowsTree,
  taskkillCommand,
  type TreeRoot,
  type WindowsStopDeps
} from '../../src/main/process/windows-tree'

const OWN = 9000
const row = (pid: number, parentPid: number, startedAt: number): ProcessRow => ({
  pid,
  parentPid,
  startedAt,
  commandLine: null
})
function tableOf(...rows: ProcessRow[]): ProcessTable {
  const children = new Map<number, ProcessRow[]>()
  for (const entry of rows)
    children.set(entry.parentPid, [...(children.get(entry.parentPid) ?? []), entry])
  return { rows: new Map(rows.map((entry) => [entry.pid, entry])), children }
}
const pids = (rows: readonly ProcessRow[]): number[] => rows.map((entry) => entry.pid)

const root = row(100, 1, 10)
const child = row(200, 100, 20)
const grandchild = row(300, 200, 30)
const tree = tableOf(row(OWN, 1, 1), root, child, grandchild)
const recorded: TreeRoot = { pid: 100, startedAt: 10, held: false }

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('plans the whole tree deepest first and taskkills from its root', () => {
  const plan = planTreeStop(tree, recorded, OWN)
  expect(pids(plan.members)).toEqual([300, 200, 100])
  expect(plan.taskkillRoots).toEqual([100])
})

it('leaves out a reused pid below a member that is older than its parent', () => {
  const plan = planTreeStop(tableOf(root, child, row(400, 200, 15)), recorded, OWN)
  expect(pids(plan.members)).toEqual([200, 100])
})

it('plans the children started after a root that is gone', () => {
  const plan = planTreeStop(tableOf(child, grandchild), recorded, OWN)
  expect(pids(plan.members)).toEqual([300, 200])
  expect(plan.taskkillRoots).toEqual([200])
})

it('leaves a stranger that took the root pid, and its children, alone', () => {
  const stranger = row(100, 1, 50)
  const plan = planTreeStop(tableOf(stranger, child, row(500, 100, 60)), recorded, OWN)
  expect(pids(plan.members)).toEqual([200])
  expect(plan.taskkillRoots).toEqual([200])
})

it('takes a held root start time from the table', () => {
  expect(pids(planTreeStop(tree, { pid: 100, startedAt: null, held: true }, OWN).members)).toEqual([
    300, 200, 100
  ])
})

it.each([
  ['a held root without a start time that is gone', { pid: 100, startedAt: null, held: true }],
  ['a root without a start time that is not held', { pid: 100, startedAt: null, held: false }],
  ['Moly itself', { pid: OWN, startedAt: 1, held: false }],
  ['the System process', { pid: 4, startedAt: 10, held: false }]
])('plans nothing for %s', (_name, target: TreeRoot) => {
  const table =
    target.startedAt === null ? tableOf(child) : tableOf(row(OWN, 1, 1), row(4, 0, 10), child)
  expect(planTreeStop(table, target, OWN)).toEqual({ members: [], taskkillRoots: [] })
})

it('ends a parent loop and never plans Moly itself', () => {
  const loop = tableOf(row(100, 300, 10), row(200, 100, 10), row(300, 200, 10))
  expect(pids(planTreeStop(loop, recorded, OWN).members).sort()).toEqual([100, 200, 300])
  const throughMoly = tableOf(root, row(OWN, 100, 20), row(600, OWN, 30))
  expect(pids(planTreeStop(throughMoly, recorded, OWN).members)).toEqual([100])
})

it('builds the taskkill command from SystemRoot', () => {
  expect(taskkillCommand({ SystemRoot: 'D:\\Win' }, [7, 8])).toEqual({
    command: 'D:\\Win\\System32\\taskkill.exe',
    args: ['/PID', '7', '/PID', '8', '/T', '/F']
  })
})

interface Fakes extends WindowsStopDeps {
  readTable: Mock<WindowsStopDeps['readTable']>
  run: Mock<WindowsStopDeps['run']>
  kill: Mock<WindowsStopDeps['kill']>
  isAlive: Mock<WindowsStopDeps['isAlive']>
  killDirect: Mock<() => void>
}

function fakes(tables: (ProcessTable | Error)[], alive: Set<number> = new Set()): Fakes {
  return {
    readTable: vi.fn(async () => {
      const next = tables.length > 1 ? tables.shift() : tables[0]
      if (next === undefined || next instanceof Error) throw next
      return next
    }),
    run: vi.fn(async () => undefined),
    kill: vi.fn((pid: number) => {
      alive.delete(pid)
    }),
    isAlive: vi.fn((pid: number) => alive.has(pid)),
    killDirect: vi.fn(),
    env: { SystemRoot: 'C:\\Windows' },
    ownPid: OWN
  }
}

it('stops a tree with one read and one hidden taskkill', async () => {
  const deps = fakes([tree])
  await stopWindowsTree(recorded, deps)
  expect(deps.readTable).toHaveBeenCalledOnce()
  expect(deps.run).toHaveBeenCalledWith(
    'C:\\Windows\\System32\\taskkill.exe',
    ['/PID', '100', '/T', '/F'],
    { timeout: 5000 }
  )
  expect(deps.kill).not.toHaveBeenCalled()
})

it('kills proven survivors deepest first and spares a pid that changed hands', async () => {
  vi.useFakeTimers({ fakeNodeBuiltins: true })
  const deps = fakes([tree, tableOf(root, child, grandchild)], new Set([100, 200, 300]))
  const stopping = stopWindowsTree(recorded, deps)
  await vi.advanceTimersByTimeAsync(50)
  await stopping
  expect(deps.readTable).toHaveBeenCalledTimes(2)
  expect(deps.kill.mock.calls.map(([pid]) => pid)).toEqual([300, 200, 100])

  const reused = fakes([tree, tableOf(root, child, row(300, 1, 70))], new Set([100, 200]))
  const stoppingReused = stopWindowsTree(recorded, reused)
  await vi.advanceTimersByTimeAsync(50)
  await stoppingReused
  expect(reused.kill.mock.calls.map(([pid]) => pid)).toEqual([200, 100])
})

it('taskkills a held root without the table, and kills it directly when that fails', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const held: TreeRoot = { pid: 100, startedAt: null, held: true }
  const deps = fakes([new ProcessTableError('unreadable')])
  await stopWindowsTree(held, deps)
  expect(deps.run).toHaveBeenCalledWith(expect.any(String), ['/PID', '100', '/T', '/F'], {
    timeout: 5000
  })
  expect(deps.killDirect).not.toHaveBeenCalled()
  deps.run.mockRejectedValueOnce(Object.assign(new Error('exit 128'), { code: 128 }))
  await stopWindowsTree(held, deps)
  expect(deps.killDirect).toHaveBeenCalledOnce()
})

it('kills nothing on an unproven pid when the table cannot be read', async () => {
  const deps = fakes([new ProcessTableError('unreadable')])
  await expect(stopWindowsTree(recorded, deps)).rejects.toBeInstanceOf(ProcessTableError)
  expect(deps.run).not.toHaveBeenCalled()
  expect(deps.kill).not.toHaveBeenCalled()
})

it('kills a held child directly when taskkill fails and still kills survivors', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.useFakeTimers({ fakeNodeBuiltins: true })
  const deps = fakes([tree], new Set([300]))
  deps.run.mockRejectedValue(Object.assign(new Error('secret output'), { code: 1 }))
  const stopping = stopWindowsTree({ pid: 100, startedAt: null, held: true }, deps)
  await vi.advanceTimersByTimeAsync(50)
  await stopping
  expect(deps.killDirect).toHaveBeenCalledOnce()
  expect(deps.kill).toHaveBeenCalledWith(300)
  expect(warn).toHaveBeenCalledWith('Stopping a process tree with taskkill failed', { code: 1 })

  const recordedDeps = fakes([tree])
  recordedDeps.run.mockRejectedValue(new Error('timeout'))
  await stopWindowsTree(recorded, recordedDeps)
  expect(recordedDeps.killDirect).not.toHaveBeenCalled()
})

it('rejects with the stop timeout when the tree never stops, and leaves no timer', async () => {
  vi.useFakeTimers({ fakeNodeBuiltins: true })
  const deps = fakes([tree], new Set([100, 200, 300]))
  deps.kill.mockImplementation(() => undefined)
  const stopping = expect(stopWindowsTree(recorded, deps)).rejects.toThrow(
    t('errors.agentStopTimeout')
  )
  await vi.advanceTimersByTimeAsync(4000)
  await stopping
  expect(vi.getTimerCount()).toBe(0)
})

it('still rejects with the stop timeout when the last table read fails', async () => {
  vi.useFakeTimers({ fakeNodeBuiltins: true })
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const deps = fakes([tree, tree, new ProcessTableError('unreadable')], new Set([300]))
  deps.kill.mockImplementation(() => undefined)
  const stopping = expect(stopWindowsTree(recorded, deps)).rejects.toThrow(
    t('errors.agentStopTimeout')
  )
  await vi.advanceTimersByTimeAsync(4000)
  await stopping
})

it('returns when what still answers is no longer the tree', async () => {
  vi.useFakeTimers({ fakeNodeBuiltins: true })
  const deps = fakes([tree, tree, tableOf(row(OWN, 1, 1))], new Set([300]))
  deps.kill.mockImplementation(() => undefined)
  const stopping = stopWindowsTree(recorded, deps)
  await vi.advanceTimersByTimeAsync(4000)
  await stopping
  expect(deps.readTable).toHaveBeenCalledTimes(3)
})
