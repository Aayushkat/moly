import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { afterEach, expect, it, vi } from 'vitest'
import { t } from '../../src/renderer/src/strings/t'
import { defaultState, parseState, StateStore } from '../../src/main/store'
import { ProcessTableError, type ProcessTable } from '../../src/main/process/process-table'
import { ProcessGroupTerminationError } from '../../src/main/agents/process-group'
import {
  rememberAgentProcess,
  forgetAgentProcess,
  sweepAgentProcesses,
  groupOwnedBy,
  withStartTime
} from '../../src/main/agents/agent-processes'

vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  execFileSync: vi.fn()
}))
const directories: string[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})
async function setup(): Promise<{ store: StateStore; file: string }> {
  const directory = await mkdtemp(join(tmpdir(), 'moly-processes-'))
  directories.push(directory)
  const file = join(directory, 'state.json')
  const store = new StateStore(file)
  return { store, file }
}
const record = { pid: 12345, token: 'unique-process-token' }

it('persists the process group and its identity before returning', async () => {
  const { store, file } = await setup()
  await rememberAgentProcess(store, record)
  const reopened = new StateStore(file)
  expect(reopened.get().agentProcesses).toEqual([record])
  await reopened.flush()
})

it('sweeps a matching descendant even after the leader exits, gently then forcibly', async () => {
  const { store } = await setup()
  await rememberAgentProcess(store, record)
  vi.mocked(execFileSync).mockReturnValue('12345 node MOLY_AGENT_GROUP_ID=unique-process-token\n')
  vi.useFakeTimers({ fakeNodeBuiltins: true })
  let alive = true
  const kill = vi.spyOn(process, 'kill').mockImplementation((_pid, signal) => {
    if (!alive) throw Object.assign(new Error('gone'), { code: 'ESRCH' })
    if (signal === 'SIGKILL') alive = false
    return true
  })
  let resumed = false
  const startup = sweepAgentProcesses(store, 'mac').then(() => {
    resumed = true
  })
  await vi.advanceTimersByTimeAsync(1999)
  expect(resumed).toBe(false)
  expect(kill).toHaveBeenCalledWith(-record.pid, 'SIGTERM')
  expect(kill).not.toHaveBeenCalledWith(-record.pid, 'SIGKILL')
  await vi.advanceTimersByTimeAsync(101)
  await startup
  expect(kill).toHaveBeenCalledWith(-record.pid, 'SIGKILL')
  expect(store.get().agentProcesses).toEqual([])
  expect(vi.getTimerCount()).toBe(0)
})

it('never signals a reused group id with a different identity', async () => {
  const { store } = await setup()
  await rememberAgentProcess(store, record)
  vi.mocked(execFileSync).mockReturnValue('12345 node MOLY_AGENT_GROUP_ID=different\n')
  const kill = vi.spyOn(process, 'kill')
  await sweepAgentProcesses(store, 'mac')
  expect(kill).not.toHaveBeenCalled()
  expect(store.get().agentProcesses).toEqual([])
})

it('keeps ownership records and blocks startup if process inspection fails', async () => {
  const { store } = await setup()
  await rememberAgentProcess(store, record)
  vi.mocked(execFileSync).mockImplementation(() => {
    throw new Error('private process output')
  })
  await expect(sweepAgentProcesses(store, 'mac')).rejects.toThrow(
    t('errors.agentProcessInspectionFailed')
  )
  expect(store.get().agentProcesses).toEqual([record])
})

it('rechecks ownership before force so a reused group is never killed', async () => {
  const { store } = await setup()
  await rememberAgentProcess(store, record)
  vi.mocked(execFileSync).mockReturnValue('12345 node MOLY_AGENT_GROUP_ID=unique-process-token\n')
  vi.useFakeTimers({ fakeNodeBuiltins: true })
  const kill = vi.spyOn(process, 'kill').mockReturnValue(true)
  const sweeping = sweepAgentProcesses(store, 'mac')
  await vi.advanceTimersByTimeAsync(1999)
  vi.mocked(execFileSync).mockReturnValue('12345 unrelated\n')
  await vi.advanceTimersByTimeAsync(2001)
  await sweeping
  expect(kill).not.toHaveBeenCalledWith(-record.pid, 'SIGKILL')
})

it('retains the record and rejects startup when the owned group cannot be stopped', async () => {
  const { store } = await setup()
  await rememberAgentProcess(store, record)
  vi.mocked(execFileSync).mockReturnValue('12345 node MOLY_AGENT_GROUP_ID=unique-process-token\n')
  vi.useFakeTimers({ fakeNodeBuiltins: true })
  vi.spyOn(process, 'kill').mockReturnValue(true)
  const failed = expect(sweepAgentProcesses(store, 'mac')).rejects.toThrow('did not stop')
  await vi.advanceTimersByTimeAsync(4000)
  await failed
  expect(store.get().agentProcesses).toEqual([record])
  expect(vi.getTimerCount()).toBe(0)
})

it.each([
  ['12345 node MOLY_AGENT_GROUP_ID=unique-process-token', true],
  ['54321 node MOLY_AGENT_GROUP_ID=unique-process-token', false],
  ['12345 node MOLY_AGENT_GROUP_ID=unique-process', false],
  ['12345 node MOLY_AGENT_GROUP_ID=unique-process-token-extra', false],
  ['\n  \n', false],
  ['\n  12345 node MOLY_AGENT_GROUP_ID=unique-process-token  \n', true]
])('matches group ownership exactly: %j', (output, owned) => {
  expect(groupOwnedBy(output, record)).toBe(owned)
})

it('forgets only the matching record and persists the remainder', async () => {
  const { store, file } = await setup()
  const other = { ...record, token: 'other' }
  await rememberAgentProcess(store, record)
  await rememberAgentProcess(store, other)
  await forgetAgentProcess(store, record)
  const reopened = new StateStore(file)
  expect(reopened.get().agentProcesses).toEqual([other])
  await reopened.flush()
})

const agentRow = { pid: record.pid, parentPid: 1, startedAt: 1763625600123, commandLine: null }
const tableWith = (rows: (typeof agentRow)[]): ProcessTable => ({
  rows: new Map(rows.map((row) => [row.pid, row])),
  children: new Map()
})

it('records no start time on macOS and never reads a process table', async () => {
  const read = vi.fn(async () => tableWith([agentRow]))
  expect(await withStartTime(record, 'mac', read)).toBe(record)
  expect(read).not.toHaveBeenCalled()
})

it('records the agent start time from the Windows process table', async () => {
  const read = vi.fn(async () => tableWith([agentRow]))
  expect(await withStartTime(record, 'windows', read)).toEqual({
    ...record,
    startedAt: 1763625600123
  })
})

it.each([
  ['the agent is not in the table', async (): Promise<ProcessTable> => tableWith([])],
  ['the table cannot be read', (): Promise<ProcessTable> => Promise.reject(new Error('unreadable'))]
])('keeps the record without a start time when %s', async (_name, read) => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  expect(await withStartTime(record, 'windows', read)).toBe(record)
})

it('replaces the remembered agent with its start time and reopens it', async () => {
  const { store, file } = await setup()
  const timed = { ...record, startedAt: 1763625600123 }
  await rememberAgentProcess(store, record)
  await rememberAgentProcess(store, timed)
  const reopened = new StateStore(file)
  expect(reopened.get().agentProcesses).toEqual([timed])
  await reopened.flush()
})

it('rejects a start time that is not a positive integer', () => {
  const state = { ...defaultState(), agentProcesses: [{ ...record, startedAt: 1.5 }] }
  expect(parseState(JSON.stringify(state))).toBeNull()
})

const timedRecord = { ...record, startedAt: 1000 }
const reopen = async (file: string): Promise<unknown[]> => {
  const reopened = new StateStore(file)
  const records = reopened.get().agentProcesses
  await reopened.flush()
  return records
}

it('reads nothing on Windows when the last run left no agent', async () => {
  const { store } = await setup()
  const stopTree = vi.fn(async () => undefined)
  await sweepAgentProcesses(store, 'windows', stopTree)
  expect(stopTree).not.toHaveBeenCalled()
  expect(execFileSync).not.toHaveBeenCalled()
})

it('stops a left agent tree by its recorded start time on Windows and forgets it', async () => {
  const { store, file } = await setup()
  await rememberAgentProcess(store, timedRecord)
  const stopTree = vi.fn(async () => undefined)
  await sweepAgentProcesses(store, 'windows', stopTree)
  expect(stopTree).toHaveBeenCalledWith({ pid: 12345, startedAt: 1000, held: false })
  expect(await reopen(file)).toEqual([])
})

it('forgets a Windows record without a start time and stops nothing', async () => {
  const { store } = await setup()
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  await rememberAgentProcess(store, record)
  const stopTree = vi.fn(async () => undefined)
  await sweepAgentProcesses(store, 'windows', stopTree)
  expect(stopTree).not.toHaveBeenCalled()
  expect(store.get().agentProcesses).toEqual([])
})

it('blocks startup and keeps the record whose tree could not be inspected on Windows', async () => {
  const { store, file } = await setup()
  const second = { pid: 23456, token: 'second', startedAt: 2000 }
  await rememberAgentProcess(store, timedRecord)
  await rememberAgentProcess(store, second)
  const stopTree = vi.fn(async ({ pid }: { pid: number }) => {
    if (pid === second.pid) throw new ProcessTableError('unreadable')
  })
  await expect(sweepAgentProcesses(store, 'windows', stopTree)).rejects.toThrow(
    t('errors.agentProcessInspectionFailed')
  )
  expect(await reopen(file)).toEqual([second])
})

it('keeps the record of a Windows tree that did not stop', async () => {
  const { store } = await setup()
  await rememberAgentProcess(store, timedRecord)
  const stopTree = vi.fn(async () => {
    throw new ProcessGroupTerminationError('did not stop')
  })
  await expect(sweepAgentProcesses(store, 'windows', stopTree)).rejects.toBeInstanceOf(
    ProcessGroupTerminationError
  )
  expect(store.get().agentProcesses).toEqual([timedRecord])
})
