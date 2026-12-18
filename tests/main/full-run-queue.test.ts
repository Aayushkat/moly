import { expect, it } from 'vitest'
import { FullRunQueue } from '../../src/main/orchestrator/full-run-queue'

function gate(): { open: () => void; wait: Promise<void> } {
  let open = (): void => {}
  const wait = new Promise<void>((resolve) => (open = resolve))
  return { open, wait }
}

it("runs a project's jobs one after another, in the order they asked", async () => {
  const queue = new FullRunQueue()
  const first = gate()
  const log: string[] = []
  const a = queue.run('p', async () => {
    log.push('a start')
    await first.wait
    log.push('a end')
  })
  const b = queue.run('p', async () => {
    log.push('b start')
  })
  await Promise.resolve()
  expect(log).toEqual(['a start'])
  first.open()
  await Promise.all([a, b])
  expect(log).toEqual(['a start', 'a end', 'b start'])
})

it('lets another project run at once', async () => {
  const queue = new FullRunQueue()
  const hold = gate()
  const log: string[] = []
  const a = queue.run('p', () => hold.wait)
  await queue.run('q', async () => log.push('q ran'))
  expect(log).toEqual(['q ran'])
  hold.open()
  await a
})

it('goes on with the next job when one fails, and hands each its own result', async () => {
  const queue = new FullRunQueue()
  const failed = queue.run('p', () => Promise.reject(new Error('no runner')))
  const next = queue.run('p', async () => 'passed')
  await expect(failed).rejects.toThrow('no runner')
  await expect(next).resolves.toBe('passed')
})
