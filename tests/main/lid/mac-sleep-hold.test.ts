import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LidHold } from '../../../src/main/lid/lid-hold'
import { addLidHolder, lidHoldersDir } from '../../../src/main/lid/lid-holders'
import { macSleepBackend } from '../../../src/main/lid/mac-sleep-hold'
import type { RunSync } from '../../../src/main/lid/pmset'
import { tEnglish } from '../../../src/renderer/src/strings/t'
import type { LidStatus, PowerSource, Settings } from '../../../src/shared/types'

const GRACE = 120_000
const SETTLE = 5_000
const STARTED = 1_700_000_000_000
const ADAPTER: Pick<Settings, 'keepAwake' | 'lidClosed'> = {
  keepAwake: 'agent',
  lidClosed: 'adapter'
}
const BATTERY: Pick<Settings, 'keepAwake' | 'lidClosed'> = {
  keepAwake: 'agent',
  lidClosed: 'battery'
}
const OFF = 'sudo pmset off'
const ON = 'sudo pmset on'

let folder: string
let marker: string
beforeEach(() => {
  vi.useFakeTimers()
  folder = mkdtempSync(join(tmpdir(), 'moly-mac-sleep-'))
  marker = join(folder, 'Moly Lab', 'mac-sleep-off')
})
afterEach(() => {
  vi.useRealTimers()
  rmSync(folder, { recursive: true, force: true })
})

interface FakeMac {
  mac: {
    sleepDisabled: boolean
    permitted: boolean
    sudo: 'allow' | 'refuse'
    power: PowerSource
    events: string[]
  }
  run: RunSync
}

/** pmset and sudo as far as the sleep switch goes; `events` also has the watchdog's start and stop. */
function fakeMac(
  o: { sleepDisabled?: boolean; permitted?: boolean; sudo?: 'allow' | 'refuse' } = {}
): FakeMac {
  const mac: FakeMac['mac'] = {
    sleepDisabled: o.sleepDisabled ?? false,
    permitted: o.permitted ?? true,
    sudo: o.sudo ?? 'allow',
    power: 'ac',
    events: [] as string[]
  }
  const run: RunSync = (file, args) => {
    if (file === '/usr/bin/pmset' && args.join(' ') === '-g') {
      return `System-wide power settings:\n SleepDisabled\t\t${mac.sleepDisabled ? 1 : 0}\n`
    }
    if (
      file === '/usr/bin/sudo' &&
      args.slice(0, 4).join(' ') === '-n /usr/bin/pmset -a disablesleep'
    ) {
      const to = args[4] === '1' ? 'off' : 'on'
      mac.events.push(`sudo pmset ${to}${existsSync(marker) ? ' marked' : ''}`)
      if (mac.sudo === 'refuse') {
        throw Object.assign(new Error('Command failed'), {
          status: 1,
          stderr: 'sudo: a password is required\n'
        })
      }
      mac.sleepDisabled = to === 'off'
      return ''
    }
    throw new Error(`unexpected ${file} ${args.join(' ')}`)
  }
  return { mac, run }
}

interface Held {
  lid: LidHold
  statuses: LidStatus[]
  lines: string[]
  errors: string[]
  lost: () => void
}

function hold({ mac, run }: FakeMac, o: { pid?: number; alive?: () => boolean } = {}): Held {
  const statuses: LidStatus[] = []
  const lines: string[] = []
  const errors: string[] = []
  let lost = (): void => {}
  const log = (event: string): void => {
    lines.push(event)
  }
  const onError = (message: string): void => {
    errors.push(message)
  }
  const lid = new LidHold({
    backend: macSleepBackend({
      run,
      marker,
      permitted: () => mac.permitted,
      powerSource: () => mac.power,
      startWatchdog: (onLost) => {
        lost = onLost
        mac.events.push('watchdog start')
        return () => mac.events.push('watchdog stop')
      },
      log,
      onError
    }),
    holders: lidHoldersDir(marker),
    self: { pid: o.pid ?? 100, startedAt: STARTED },
    alive: o.alive ?? (() => true),
    log,
    publish: (status) => statuses.push(status),
    onError,
    graceMs: GRACE
  })
  return { lid, statuses, lines, errors, lost: () => lost() }
}

it('switches sleep off while agents work and through the grace period, then back on', () => {
  const fake = fakeMac()
  const { lid, statuses, lines } = hold(fake)
  lid.onState(true, ADAPTER)
  expect(fake.mac.sleepDisabled).toBe(true)
  expect(statuses.at(-1)).toEqual({ state: 'sleep-off', sources: ['ac'] })
  // The marker is written and the watchdog started before sleep goes off.
  expect(fake.mac.events).toEqual(['watchdog start', `${OFF} marked`])

  lid.onState(false, ADAPTER)
  vi.advanceTimersByTime(GRACE - 1)
  expect(fake.mac.sleepDisabled).toBe(true)
  vi.advanceTimersByTime(1)
  expect(fake.mac.sleepDisabled).toBe(false)
  expect(existsSync(marker)).toBe(false)
  expect(fake.mac.events).toEqual([
    'watchdog start',
    `${OFF} marked`,
    `${ON} marked`,
    'watchdog stop'
  ])
  expect(statuses.at(-1)).toEqual({ state: 'sleep-on' })
  expect(lines).toEqual(['sleep off choice=adapter', 'sleep on hold-end'])
})

it('switches sleep back on synchronously on Quit, once', () => {
  const fake = fakeMac()
  const { lid } = hold(fake)
  lid.onState(true, BATTERY)
  lid.dispose()
  expect(fake.mac.sleepDisabled).toBe(false)
  expect(fake.mac.events.filter((event) => event.startsWith(ON))).toHaveLength(1)
  lid.powerChanged('dc')
  lid.onState(true, BATTERY)
  expect(fake.mac.sleepDisabled).toBe(false)
  expect(vi.getTimerCount()).toBe(0)
})

it('never runs sudo without the permission, and says it is needed', () => {
  const fake = fakeMac({ permitted: false })
  const { lid, statuses } = hold(fake)
  lid.onState(true, ADAPTER)
  expect(fake.mac.events).toEqual([])
  expect(statuses.at(-1)).toEqual({ state: 'needs-permission' })
  expect(existsSync(join(lidHoldersDir(marker), '100'))).toBe(false)
  lid.onState(false, ADAPTER)
  vi.advanceTimersByTime(GRACE)
  expect(statuses.at(-1)).toEqual({ state: 'untouched' })
})

it('switches sleep off mid-work once the permission is allowed, and does nothing when not holding', () => {
  const fake = fakeMac({ permitted: false })
  const { lid, statuses } = hold(fake)
  lid.retry()
  expect(statuses).toEqual([])
  lid.onState(true, ADAPTER)
  fake.mac.permitted = true
  lid.retry()
  expect(fake.mac.sleepDisabled).toBe(true)
  expect(statuses.at(-1)).toEqual({ state: 'sleep-off', sources: ['ac'] })
})

it('holds again in the same work when the permission is removed and then allowed', () => {
  const fake = fakeMac()
  const { lid, statuses } = hold(fake)
  lid.onState(true, ADAPTER)
  // Remove's root script switches sleep on and deletes the permission; Moly then lets the hold go.
  fake.mac.sleepDisabled = false
  fake.mac.permitted = false
  lid.putBack()
  expect(existsSync(marker)).toBe(false)
  fake.mac.permitted = true
  lid.retry()
  expect(fake.mac.sleepDisabled).toBe(true)
  expect(statuses.at(-1)).toEqual({ state: 'sleep-off', sources: ['ac'] })
})

it('says sudo refused, and leaves no marker or watchdog behind', () => {
  const fake = fakeMac({ sudo: 'refuse' })
  const { lid, statuses } = hold(fake)
  lid.onState(true, ADAPTER)
  expect(statuses.at(-1)).toEqual({ state: 'sudo-refused' })
  expect(fake.mac.events).toEqual(['watchdog start', `${OFF} marked`, 'watchdog stop'])
  expect(existsSync(marker)).toBe(false)
})

it('never touches sleep the user switched off themselves', () => {
  const fake = fakeMac({ sleepDisabled: true })
  const { lid, statuses } = hold(fake)
  lid.onState(true, BATTERY)
  expect(statuses.at(-1)).toEqual({ state: 'users-own' })
  lid.onState(false, BATTERY)
  vi.advanceTimersByTime(GRACE)
  lid.dispose()
  expect(fake.mac.events).toEqual([])
  expect(fake.mac.sleepDisabled).toBe(true)
})

it('on the adapter choice switches sleep on at once on battery, and off once the adapter settles', () => {
  const fake = fakeMac()
  const { lid, statuses, lines } = hold(fake)
  lid.onState(true, ADAPTER)

  fake.mac.power = 'dc'
  lid.powerChanged('dc')
  expect(fake.mac.sleepDisabled).toBe(false)
  expect(statuses.at(-1)).toEqual({ state: 'sleep-on' })
  expect(existsSync(marker)).toBe(false)

  // A burst: plugged in, out and in again within the settle time.
  fake.mac.power = 'ac'
  lid.powerChanged('ac')
  fake.mac.power = 'dc'
  lid.powerChanged('dc')
  fake.mac.power = 'ac'
  lid.powerChanged('ac')
  vi.advanceTimersByTime(SETTLE - 1)
  expect(fake.mac.sleepDisabled).toBe(false)
  vi.advanceTimersByTime(1)
  expect(fake.mac.sleepDisabled).toBe(true)
  expect(fake.mac.events).toEqual([
    'watchdog start',
    `${OFF} marked`,
    `${ON} marked`,
    'watchdog stop',
    'watchdog start',
    `${OFF} marked`
  ])
  expect(lines.slice(1, 2)).toEqual(['sleep on power'])
})

it('keeps sleep off on battery for the battery choice, and ignores power changes when not holding', () => {
  const fake = fakeMac()
  const { lid } = hold(fake)
  lid.powerChanged('dc')
  expect(fake.mac.events).toEqual([])
  lid.onState(true, BATTERY)
  fake.mac.power = 'dc'
  lid.powerChanged('dc')
  expect(fake.mac.sleepDisabled).toBe(true)
  expect(fake.mac.events).toEqual(['watchdog start', `${OFF} marked`])
})

it('leaves sleep off for another live Moly when its own hold ends, and the last one switches it on', () => {
  const fake = fakeMac()
  const first = hold(fake, { pid: 100 })
  const second = hold(fake, { pid: 200 })
  first.lid.onState(true, ADAPTER)
  second.lid.onState(true, ADAPTER)
  expect(second.statuses.at(-1)).toEqual({ state: 'sleep-off', sources: ['ac'] })

  first.lid.dispose()
  expect(fake.mac.sleepDisabled).toBe(true)
  expect(first.lines.at(-1)).toBe('kept for another Moly')

  second.lid.dispose()
  expect(fake.mac.sleepDisabled).toBe(false)
  expect(fake.mac.events.filter((event) => event.startsWith('sudo'))).toEqual([
    `${OFF} marked`,
    `${ON} marked`
  ])
  // Each Moly ran its own watchdog while sleep was off, and stopped it when it let go.
  expect(fake.mac.events.filter((event) => event.startsWith('watchdog'))).toEqual([
    'watchdog start',
    'watchdog start',
    'watchdog stop',
    'watchdog stop'
  ])
})

it('switches sleep on when two Molys on the adapter choice go on battery together', () => {
  const fake = fakeMac()
  const first = hold(fake, { pid: 100 })
  const second = hold(fake, { pid: 200 })
  first.lid.onState(true, ADAPTER)
  second.lid.onState(true, ADAPTER)
  fake.mac.power = 'dc'
  first.lid.powerChanged('dc')
  second.lid.powerChanged('dc')
  expect(fake.mac.sleepDisabled).toBe(false)
  expect(existsSync(marker)).toBe(false)
  expect(first.lines.at(-1)).toBe('kept for another Moly')
  expect(second.statuses.at(-1)).toEqual({ state: 'sleep-on' })
})

it('switches sleep on once the battery choice ends while an adapter choice is on battery', () => {
  const fake = fakeMac()
  const battery = hold(fake, { pid: 100 })
  const adapter = hold(fake, { pid: 200 })
  fake.mac.power = 'dc'
  battery.lid.onState(true, BATTERY)
  adapter.lid.onState(true, ADAPTER)
  expect(fake.mac.sleepDisabled).toBe(true)
  battery.lid.dispose()
  expect(fake.mac.sleepDisabled).toBe(false)
})

it('at start switches sleep on left off by a Moly that ended, unless another Moly still holds it', () => {
  const fake = fakeMac({ sleepDisabled: true })
  mkdirSync(join(folder, 'Moly Lab'), { recursive: true })
  writeFileSync(marker, '')
  addLidHolder(lidHoldersDir(marker), { pid: 7, startedAt: STARTED })

  expect(hold(fake, { alive: () => true }).lid.restoreLeftOver()).toBeNull()
  expect(fake.mac.sleepDisabled).toBe(true)

  const { lid, lines } = hold(fake, { alive: () => false })
  expect(lid.restoreLeftOver()).toEqual({ state: 'sleep-on' })
  expect(fake.mac.sleepDisabled).toBe(false)
  expect(existsSync(marker)).toBe(false)
  expect(lines).toEqual(['sleep on after-exit'])
})

it('at start only deletes a marker when the watchdog already switched sleep on', () => {
  const fake = fakeMac()
  mkdirSync(join(folder, 'Moly Lab'), { recursive: true })
  writeFileSync(marker, '')
  expect(hold(fake).lid.restoreLeftOver()).toBeNull()
  expect(existsSync(marker)).toBe(false)
  expect(fake.mac.events).toEqual([])
})

it('keeps the marker and watchdog when sudo will not switch sleep back on, and tries again on Quit', () => {
  const fake = fakeMac()
  const { lid, errors } = hold(fake)
  lid.onState(true, ADAPTER)
  fake.mac.sudo = 'refuse'
  lid.onState(true, { keepAwake: 'agent', lidClosed: 'sleep' })
  expect(errors).toEqual([tEnglish('errors.macSleepNotSwitchedOn')])
  expect(existsSync(marker)).toBe(true)
  expect(fake.mac.events.at(-1)).toBe(`${ON} marked`)

  fake.mac.sudo = 'allow'
  lid.dispose()
  expect(fake.mac.sleepDisabled).toBe(false)
  expect(existsSync(marker)).toBe(false)
  expect(fake.mac.events.at(-1)).toBe('watchdog stop')
})

it('says when the watchdog stops, and starts it again with the next change', () => {
  const fake = fakeMac()
  const { lid, errors, lost } = hold(fake)
  lid.onState(true, ADAPTER)
  lost()
  expect(errors).toEqual([tEnglish('errors.macSleepWatchdogStopped')])
  lid.powerChanged('dc')
  expect(fake.mac.events.at(-1)).toBe('watchdog start')
})
