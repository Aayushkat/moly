import { expect, it } from 'vitest'
import { RUNNING_BUILD, stamped, writtenByNewer } from '../../src/main/written-by'

const running = { builtAt: '2026-11-14T08:00:00.000Z' }

it('stamps a copy of the data with this build, replacing a stamp it carried', () => {
  const data = { version: 1, writtenBy: running }
  expect(stamped(data)).toEqual({ version: 1, writtenBy: RUNNING_BUILD })
  expect(data).toEqual({ version: 1, writtenBy: running })
})

it('tells a file written by a newer build from one written by this or an older build', () => {
  expect(writtenByNewer({ writtenBy: { builtAt: '2026-11-14T08:01:00.000Z' } }, running)).toBe(true)
  for (const file of [
    { writtenBy: running },
    { writtenBy: { builtAt: '2026-11-13T08:00:00.000Z' } },
    { writtenBy: { builtAt: 'invalid' } },
    { writtenBy: { builtAt: 42 } },
    { writtenBy: '2027-01-01T00:00:00.000Z' },
    { version: 1 },
    [],
    null,
    'text'
  ])
    expect(writtenByNewer(file, running)).toBe(false)
})
