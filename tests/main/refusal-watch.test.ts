import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { PassThrough } from 'node:stream'
import { afterEach, expect, it, vi } from 'vitest'
import { runFile, spawnProcess } from '../../src/main/process/spawn'
import { watchFolderRefusals } from '../../src/main/folder-access/refusal-watch'
import type { AccessRefusal } from '../../src/main/folder-access/tcc-log'

vi.mock('../../src/main/process/spawn', () => ({ spawnProcess: vi.fn(), runFile: vi.fn() }))

class FakeStream extends EventEmitter {
  stdout = new PassThrough()
  stderr = new PassThrough()
  kill = vi.fn(() => true)
}

type Reported = [refusal: AccessRefusal, group: number | null]

function reported(): { onRefusal: (...args: Reported) => void; next: Promise<Reported> } {
  const { promise, resolve } = Promise.withResolvers<Reported>()
  return { onRefusal: (...args) => resolve(args), next: promise }
}

function startStream(): FakeStream {
  const stream = new FakeStream()
  vi.mocked(spawnProcess).mockReturnValue(stream as never)
  return stream
}

const desktopRefusal = readFileSync('tests/fixtures/tcc-log/refusals.ndjson', 'utf8')
  .split('\n')
  .filter((line) => line.includes('msgID=77517.55,'))

afterEach(() => {
  vi.restoreAllMocks()
})

it('reports a refusal with the group of the refused process, and stop ends the stream', async () => {
  const stream = startStream()
  vi.mocked(runFile).mockResolvedValue({ stdout: ' 4321\n', stderr: '' } as never)
  const { onRefusal, next } = reported()
  const stop = watchFolderRefusals({ bundleId: 'dev.molylab.app', onRefusal })
  expect(vi.mocked(spawnProcess).mock.calls[0][0]).toBe('/usr/bin/log')
  stream.stdout.write(`${desktopRefusal.join('\n')}\n`)
  expect(await next).toEqual([
    expect.objectContaining({ service: 'SystemPolicyDesktopFolder', accessingPid: 22015 }),
    4321
  ])
  expect(runFile).toHaveBeenCalledWith('/bin/ps', ['-o', 'pgid=', '-p', '22015'], expect.anything())
  stop()
  stream.emit('close', null, 'SIGTERM')
  expect(stream.kill).toHaveBeenCalledOnce()
})

it('reports no group for a process that exited before its group was read', async () => {
  const stream = startStream()
  vi.mocked(runFile).mockRejectedValue(new Error('ps exited with 1'))
  const { onRefusal, next } = reported()
  watchFolderRefusals({ bundleId: 'dev.molylab.app', onRefusal })
  stream.stdout.write(`${desktopRefusal.join('\n')}\n`)
  expect((await next)[1]).toBeNull()
})

it('logs once, with what log stream wrote, when the stream itself fails', async () => {
  const stream = startStream()
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const stop = watchFolderRefusals({ bundleId: 'dev.molylab.app', onRefusal: vi.fn() })
  const written = new Promise((resolve) => stream.stderr.once('data', resolve))
  stream.stderr.write('log: Could not open the log store\n')
  await written
  stream.emit('close', 1, null)
  stream.emit('error', new Error('spawn /usr/bin/log ENOENT'))
  stop()
  expect(log).toHaveBeenCalledOnce()
  expect(log.mock.calls[0][1]).toBe('log: Could not open the log store')
  expect(stream.kill).not.toHaveBeenCalled()
})
