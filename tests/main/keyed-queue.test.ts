import { expect, it } from 'vitest'
import { KeyedQueue } from '../../src/main/keyed-queue'

it('releases settled tails without deleting a newer operation', async () => {
  const queue = new KeyedQueue()
  const tails = Reflect.get(queue, 'tails') as Map<string, Promise<unknown>>
  const release = Promise.withResolvers<void>()
  const first = queue.run('one', async () => 'value')
  const second = queue.run('one', () => release.promise)
  await first
  expect(tails.size).toBe(1)
  release.resolve()
  await second
  await Promise.resolve()
  expect(tails.size).toBe(0)
  const failure = queue.run('one', async () => {
    throw new Error('failed')
  })
  await expect(failure).rejects.toThrow('failed')
  expect(tails.size).toBe(0)
})

it('the stored tail does not retain the operation result', async () => {
  const queue = new KeyedQueue()
  const result = queue.run('one', async () => ({ value: 'large' }))
  const tails = Reflect.get(queue, 'tails') as Map<string, Promise<unknown>>
  const tail = tails.get('one')
  expect(await result).toEqual({ value: 'large' })
  expect(await tail).toBeUndefined()
})

it('drains once every run started so far has settled, failed ones too', async () => {
  const queue = new KeyedQueue()
  const release = Promise.withResolvers<void>()
  const held = queue.run('one', () => release.promise)
  const failed = queue.run('two', async () => {
    throw new Error('failed')
  })
  await expect(failed).rejects.toThrow('failed')
  let drained = false
  const draining = queue.drain().then(() => {
    drained = true
  })
  await Promise.resolve()
  expect(drained).toBe(false)
  release.resolve()
  await Promise.all([held, draining])
  expect(drained).toBe(true)
})
