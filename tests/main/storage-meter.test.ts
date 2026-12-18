import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Measurement } from '../../src/main/storage/measure'
import { StorageMeter } from '../../src/main/storage/storage-meter'
import type { StorageKey, StorageReport } from '../../src/shared/storage'

type Sizes = Record<StorageKey, number>

const SIZES: Sizes = { worktrees: 5, chats: 4, checkpoints: 3, claudeProjects: 2, codexSessions: 1 }
const places = Object.fromEntries(Object.keys(SIZES).map((key) => [key, `~/${key}`])) as Record<
  StorageKey,
  string
>

const measured = (errors: unknown[] = []): Measurement => ({ bytes: SIZES, errors })

function setup(
  measure = vi.fn<() => Promise<Measurement>>(() => Promise.resolve(measured())),
  stuckDeletes: () => readonly string[] = () => []
): {
  meter: StorageMeter
  reports: StorageReport[]
  measure: typeof measure
  openPath: ReturnType<typeof vi.fn<(path: string) => Promise<string>>>
} {
  const reports: StorageReport[] = []
  const openPath = vi.fn<(path: string) => Promise<string>>(() => Promise.resolve(''))
  const meter = new StorageMeter({
    measure,
    places,
    openTargets: { ...places, checkpoints: '/data' },
    openPath,
    stuckDeletes,
    emit: (report) => reports.push(report)
  })
  return { meter, reports, measure, openPath }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

it('shows Measuring on opening, then the sizes', async () => {
  const { meter, reports } = setup()
  meter.open()
  expect(reports.at(-1)).toMatchObject({ measuring: true, bytes: {}, failed: false })
  await vi.advanceTimersByTimeAsync(0)
  expect(reports.at(-1)).toMatchObject({ measuring: false, bytes: SIZES, failed: false })
  meter.dispose()
})

it('reports the deleted items Windows would not recycle, as they are when each report is built', async () => {
  let stuck = ['~/molylab/held-deletes/slot/pack']
  const { meter, reports } = setup(undefined, () => stuck)
  meter.open()
  expect(reports.at(-1)?.stuckDeletes).toEqual(['~/molylab/held-deletes/slot/pack'])
  stuck = []
  await vi.advanceTimersByTimeAsync(0)
  expect(reports.at(-1)?.stuckDeletes).toEqual([])
  meter.dispose()
})

it('keeps the old sizes while the next measurement runs', async () => {
  const { meter, reports } = setup()
  meter.open()
  await vi.advanceTimersByTimeAsync(0)
  meter.open()
  expect(reports.at(-1)).toMatchObject({ measuring: true, bytes: SIZES })
  meter.dispose()
})

it('measures once at a time and again every hour', async () => {
  let release = (): void => undefined
  const measure = vi.fn(
    () =>
      new Promise<Measurement>((resolve) => {
        release = () => resolve(measured())
      })
  )
  const { meter } = setup(measure)
  meter.open()
  meter.open()
  expect(measure).toHaveBeenCalledTimes(1)
  release()
  await vi.advanceTimersByTimeAsync(0)
  await vi.advanceTimersByTimeAsync(3_600_000)
  expect(measure).toHaveBeenCalledTimes(2)
  meter.dispose()
})

it('stops measuring when the app quits', async () => {
  const { meter, measure, reports } = setup()
  meter.open()
  await vi.advanceTimersByTimeAsync(0)
  meter.dispose()
  const emitted = reports.length
  await vi.advanceTimersByTimeAsync(7_200_000)
  expect(measure).toHaveBeenCalledTimes(1)
  expect(reports).toHaveLength(emitted)
})

it('reports a failed measurement and keeps the sizes it had', async () => {
  const measure = vi
    .fn<() => Promise<Measurement>>()
    .mockResolvedValueOnce(measured())
    .mockRejectedValueOnce(new Error('denied'))
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const { meter, reports } = setup(measure)
  meter.open()
  await vi.advanceTimersByTimeAsync(0)
  meter.open()
  await vi.advanceTimersByTimeAsync(0)
  expect(reports.at(-1)).toMatchObject({ measuring: false, failed: true, bytes: SIZES })
  expect(error).toHaveBeenCalled()
  meter.dispose()
})

it('keeps the old size of a kind that could not be measured now', async () => {
  const measure = vi
    .fn<() => Promise<Measurement>>()
    .mockResolvedValueOnce(measured())
    .mockResolvedValueOnce({ bytes: { chats: 9 }, errors: [new Error('denied')] })
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const { meter, reports } = setup(measure)
  meter.open()
  await vi.advanceTimersByTimeAsync(0)
  meter.open()
  await vi.advanceTimersByTimeAsync(0)
  expect(reports.at(-1)).toMatchObject({ failed: true, bytes: { ...SIZES, chats: 9 } })
  expect(error).toHaveBeenCalled()
  meter.dispose()
})

it('opens the folder of a kind in Finder and says when it cannot', async () => {
  const { meter, openPath } = setup()
  await meter.show('checkpoints')
  expect(openPath).toHaveBeenCalledWith('/data')
  openPath.mockResolvedValueOnce('No such file')
  await expect(meter.show('worktrees')).rejects.toThrow('~/worktrees')
})
