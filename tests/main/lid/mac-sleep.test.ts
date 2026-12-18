import { describe, expect, it } from 'vitest'
import { parseSleepDisabled, sleepWanted, sudoersLine } from '../../../src/main/lid/mac-sleep'
import { tEnglish } from '../../../src/renderer/src/strings/t'

describe('sudoersLine', () => {
  it('allows the user only the two pmset switches, as root, without a password', () => {
    expect(sudoersLine('anna')).toBe(
      'anna ALL=(root) NOPASSWD: /usr/bin/pmset -a disablesleep 1, /usr/bin/pmset -a disablesleep 0\n'
    )
  })

  it.each(['anna', 'j.doe', 'dev-2', '_moly', 'a'])('accepts the macOS short name %s', (user) => {
    expect(sudoersLine(user).startsWith(`${user} ALL=(root) `)).toBe(true)
  })

  it.each([
    '',
    'ADMIN',
    'ALL',
    'Anna',
    '-anna',
    '2anna',
    'anna smith',
    'anna,root',
    'anna:x',
    'anna=x',
    '!anna',
    '%admin',
    '#0',
    'anna\\',
    'anna\nroot ALL=(ALL) ALL',
    '"anna"',
    'ánna'
  ])('refuses the name %j', (user) => {
    expect(() => sudoersLine(user)).toThrow(tEnglish('errors.macUserNameUnsafe', { user }))
  })
})

describe('parseSleepDisabled', () => {
  // As `pmset -g` printed it on a MacBook with sleep switched off.
  const switchedOff =
    'System-wide power settings:\n SleepDisabled\t\t1\nCurrently in use:\n standby              1\n Sleep On Power Button 1\n'

  it('reads the system-wide sleep switch', () => {
    expect(parseSleepDisabled(switchedOff)).toBe(true)
    expect(parseSleepDisabled(switchedOff.replace('\t1', '\t0'))).toBe(false)
  })

  it('reads sleep as on when pmset prints no switch under its header', () => {
    expect(parseSleepDisabled('System-wide power settings:\nCurrently in use:\n sleep 1\n')).toBe(
      false
    )
  })

  it('refuses output that is not pmset’s or does not hold a 0 or 1', () => {
    const unreadable = tEnglish('errors.macSleepUnreadable')
    expect(() => parseSleepDisabled('pmset: command not found\n')).toThrow(unreadable)
    expect(() => parseSleepDisabled('System-wide power settings:\n SleepDisabled\n1\n')).toThrow(
      unreadable
    )
    expect(() => parseSleepDisabled(switchedOff.replace('\t1', '\t2'))).toThrow(unreadable)
  })
})

describe('sleepWanted', () => {
  it('keeps sleep off on the adapter for both choices, and on battery only for the battery choice', () => {
    expect(sleepWanted('adapter', 'ac')).toBe(true)
    expect(sleepWanted('battery', 'ac')).toBe(true)
    expect(sleepWanted('battery', 'dc')).toBe(true)
    expect(sleepWanted('adapter', 'dc')).toBe(false)
  })
})
