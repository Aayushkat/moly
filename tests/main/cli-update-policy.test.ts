import { expect, it } from 'vitest'
import {
  CHECK_INTERVAL_MS,
  checkDue,
  decideUpdate,
  type UpdateFacts
} from '../../src/main/agents/cli-update-policy'

const facts: UpdateFacts = {
  enabled: true,
  updatable: true,
  installed: '2.1.321',
  latest: { kind: 'known', version: '2.1.352' },
  minimum: '2.1.319',
  busy: false
}

const decide = (change: Partial<UpdateFacts>): string => decideUpdate({ ...facts, ...change })
const latest = (version: string): UpdateFacts['latest'] => ({ kind: 'known', version })

it('updates an idle agent that has a newer version', () => {
  expect(decide({})).toBe('update')
})

it('waits while a session of the agent is mid-turn', () => {
  expect(decide({ busy: true })).toBe('wait')
})

it('leaves everything alone when the switch is off, whatever else is true', () => {
  expect(decide({ enabled: false })).toBe('off')
  expect(decide({ enabled: false, updatable: false, busy: true })).toBe('off')
})

it('says unsupported when the channel has no updater', () => {
  expect(decide({ updatable: false, latest: { kind: 'unreported' } })).toBe('unsupported')
  expect(decide({ updatable: false, busy: true })).toBe('unsupported')
})

it('is current when installed is the newest or newer, even if the channel reports an older latest', () => {
  expect(decide({ installed: '2.1.352' })).toBe('current')
  expect(decide({ installed: '2.2.0' })).toBe('current')
  expect(decide({ installed: '2.1.352', busy: true })).toBe('current')
  expect(decide({ installed: '2.1.400', latest: latest('2.1.310') })).toBe('current')
})

it('compares numbers, not text', () => {
  expect(decide({ installed: '2.1.9', latest: latest('2.1.10'), minimum: '2.1.0' })).toBe('update')
  expect(decide({ installed: '2.1.10', latest: latest('2.1.9'), minimum: '2.1.0' })).toBe('current')
})

it('updates, or waits when busy, an installed version below the minimum that has a newer one', () => {
  expect(decide({ installed: '2.1.300' })).toBe('update')
  expect(decide({ installed: '2.1.300', busy: true })).toBe('wait')
  expect(decide({ installed: '2.1.300', latest: latest('2.1.310') })).toBe('update')
})

it('leaves it to the person when the channel offers nothing newer than a version Moly refuses', () => {
  expect(decide({ installed: '2.1.310', latest: latest('2.1.310') })).toBe('unsupported')
})

it('updates an idle agent whose channel only the update itself can check', () => {
  const unreported = { latest: { kind: 'unreported' } } as const
  expect(decide(unreported)).toBe('update')
  expect(decide({ ...unreported, busy: true })).toBe('wait')
})

it('checks a CLI never checked, or last checked a day ago or at an unreadable time', () => {
  const now = Date.parse('2026-12-19T12:00:00.000Z')
  expect(checkDue(null, now)).toBe(true)
  expect(checkDue(new Date(now - CHECK_INTERVAL_MS + 1).toISOString(), now)).toBe(false)
  expect(checkDue(new Date(now - CHECK_INTERVAL_MS).toISOString(), now)).toBe(true)
  expect(checkDue('not a time', now)).toBe(true)
})
