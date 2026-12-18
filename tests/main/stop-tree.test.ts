import { EventEmitter } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'
import type { ChildProcess } from 'node:child_process'
import { killProcessGroup } from '../../src/main/agents/process-group'
import { stopProcessTree } from '../../src/main/process/stop-tree'
import { stopWindowsTree } from '../../src/main/process/windows-tree'

vi.mock('../../src/main/process/windows-tree', () => ({ stopWindowsTree: vi.fn(async () => {}) }))

afterEach(() => {
  vi.restoreAllMocks()
  vi.mocked(stopWindowsTree).mockClear()
})

function childOf(exited: boolean): ChildProcess {
  return Object.assign(new EventEmitter(), {
    pid: 4242,
    exitCode: exited ? 0 : null,
    signalCode: null,
    kill: vi.fn(() => true)
  }) as unknown as ChildProcess
}

it('stops the process group on macOS', async () => {
  const kill = vi.spyOn(process, 'kill').mockImplementation(() => {
    throw Object.assign(new Error('gone'), { code: 'ESRCH' })
  })
  await stopProcessTree(childOf(false), undefined, 'mac')
  expect(kill).toHaveBeenCalledWith(-4242, 'SIGTERM')
  expect(stopWindowsTree).not.toHaveBeenCalled()
})

it('leaves a Windows child that exited with no recorded start time alone', async () => {
  await stopProcessTree(childOf(true), undefined, 'windows')
  expect(stopWindowsTree).not.toHaveBeenCalled()
})

it('stops an exited Windows child by its recorded start time, not as held', async () => {
  await stopProcessTree(childOf(true), 1000, 'windows')
  expect(stopWindowsTree).toHaveBeenCalledWith(
    { pid: 4242, startedAt: 1000, held: false },
    expect.anything()
  )
})

it('stops a running Windows child as held, falling back to its own handle', async () => {
  const child = childOf(false)
  await stopProcessTree(child, undefined, 'windows')
  expect(stopWindowsTree).toHaveBeenCalledWith(
    { pid: 4242, startedAt: null, held: true },
    expect.anything()
  )
  vi.mocked(stopWindowsTree).mock.calls[0][1]?.killDirect?.()
  expect(child.kill).toHaveBeenCalledOnce()
})

it('kills a whole group at once and treats a gone group as done', () => {
  const kill = vi.spyOn(process, 'kill').mockReturnValue(true)
  killProcessGroup(4242)
  expect(kill).toHaveBeenCalledWith(-4242, 'SIGKILL')
  kill.mockImplementation(() => {
    throw Object.assign(new Error('gone'), { code: 'ESRCH' })
  })
  expect(() => killProcessGroup(4242)).not.toThrow()
  kill.mockImplementation(() => {
    throw Object.assign(new Error('denied'), { code: 'EPERM' })
  })
  expect(() => killProcessGroup(4242)).toThrow('denied')
})
