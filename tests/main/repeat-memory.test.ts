import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { RepeatMemory } from '../../src/main/comms/repeat-memory'
import { DUPLICATE_WINDOW_MS } from '../../src/main/comms/guard'
import { LinearWriteUnknown } from '../../src/main/linear/api'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

it('remembers results per session, tool and JSON input until the window ends', async () => {
  const memory = new RepeatMemory()
  const action = vi.fn(async () => ({ id: 'first' }))
  const run = (
    session = 's',
    tool = 'create',
    input = { title: 'one' }
  ): Promise<{ id: string; repeated?: true }> => memory.run(session, tool, input, action)
  expect(await run()).toEqual({ id: 'first' })
  await vi.advanceTimersByTimeAsync(DUPLICATE_WINDOW_MS - 1)
  expect(await run()).toEqual({ id: 'first', repeated: true })
  expect(action).toHaveBeenCalledTimes(1)
  await run('other')
  await run('s', 'comment')
  await run('s', 'create', { title: 'two' })
  expect(action).toHaveBeenCalledTimes(4)
  await vi.advanceTimersByTimeAsync(1)
  expect(await run()).toEqual({ id: 'first' })
  expect(action).toHaveBeenCalledTimes(5)
})

it('shares an in-flight action even after ten minutes and starts the window on success', async () => {
  const memory = new RepeatMemory()
  const pending = Promise.withResolvers<{ id: string }>()
  const action = vi.fn(() => pending.promise)
  const first = memory.run('s', 'create', {}, action)
  await vi.advanceTimersByTimeAsync(DUPLICATE_WINDOW_MS)
  const second = memory.run('s', 'create', {}, action)
  pending.resolve({ id: 'first' })
  expect(await first).toEqual({ id: 'first' })
  expect(await second).toEqual({ id: 'first', repeated: true })
  expect(await memory.run('s', 'create', {}, action)).toEqual({ id: 'first', repeated: true })
  expect(action).toHaveBeenCalledTimes(1)
})

it.each([new Error('failed'), new LinearWriteUnknown()])(
  'rejects every waiter and allows a retry after %s',
  async (error) => {
    const memory = new RepeatMemory()
    const pending = Promise.withResolvers<{ id: string }>()
    const action = vi.fn(() => pending.promise)
    const first = memory.run('s', 'create', {}, action)
    const second = memory.run('s', 'create', {}, action)
    const settled = Promise.allSettled([first, second])
    pending.reject(error)
    expect(await settled).toEqual([
      { status: 'rejected', reason: error },
      { status: 'rejected', reason: error }
    ])
    expect(action).toHaveBeenCalledTimes(1)
    expect(await memory.run('s', 'create', {}, async () => ({ id: 'retry' }))).toEqual({
      id: 'retry'
    })
  }
)

it('revokes completed and in-flight records without affecting another session', async () => {
  const memory = new RepeatMemory()
  const pending = Promise.withResolvers<{ id: string }>()
  const first = memory.run('s', 'create', {}, () => pending.promise)
  await memory.run('other', 'create', {}, async () => ({ id: 'other' }))
  memory.revoke('s')
  pending.resolve({ id: 'old' })
  await first
  expect(await memory.run('s', 'create', {}, async () => ({ id: 'new' }))).toEqual({ id: 'new' })
  memory.revoke('s')
  expect(await memory.run('s', 'create', {}, async () => ({ id: 'next' }))).toEqual({ id: 'next' })
  expect(await memory.run('other', 'create', {}, async () => ({ id: 'wrong' }))).toEqual({
    id: 'other',
    repeated: true
  })
})
