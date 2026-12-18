import { afterEach, expect, it } from 'vitest'
import {
  badgeLabel,
  durationLabel,
  countdownLabel,
  clockTime,
  dayClockTime,
  dayOrTime,
  errorMessage,
  formatDay,
  goalStatsOf,
  helperLabel,
  messageTimeLabel,
  missingFolderIn,
  shortRef,
  sizeLabel,
  tokensLabel
} from '../../src/renderer/src/format'
import { setLanguage, t } from '../../src/renderer/src/strings/t'

afterEach(() => setLanguage('en'))

it("errorMessage strips Electron's invoke prefix and the error class", () => {
  const wrapped = new Error(
    "Error invoking remote method 'moly:createTask': Error: Not a git repository"
  )
  expect(errorMessage(wrapped)).toBe('Not a git repository')
  expect(errorMessage(new Error('Agent process exited (code 3)'))).toBe(
    'Agent process exited (code 3)'
  )
  expect(errorMessage('plain')).toBe('plain')
})

it('missingFolderIn finds the folder of a missing-folder error, and nothing in other messages', () => {
  const missing = t('errors.taskFolderMissing', { path: '/Users/me/molylab/worktrees/a/b/c' })
  expect(missingFolderIn(missing)).toBe('/Users/me/molylab/worktrees/a/b/c')
  expect(
    missingFolderIn(t('errors.taskFolderMissing', { path: '/Users/me/Project folders/task ' }))
  ).toBe('/Users/me/Project folders/task ')
  expect(missingFolderIn(t('errors.agentExited', { code: 3 }))).toBeNull()
  expect(missingFolderIn('Use a/relative/path')).toBeNull()
  expect(missingFolderIn('spawn /opt/homebrew/bin/claude EACCES')).toBeNull()
  expect(
    missingFolderIn('error: could not lock config file /Users/me/.gitconfig: Permission denied')
  ).toBeNull()
})

it('missingFolderIn reads the missing-folder error in the language chosen after start', () => {
  setLanguage('ru')
  const missing = t('errors.taskFolderMissing', { path: '/Users/me/a b' })
  expect(missing).toBe('Папка рабочей копии не найдена: /Users/me/a b')
  expect(missingFolderIn(missing)).toBe('/Users/me/a b')
})

it('formatDay formats ISO dates without locale-dependent month names', () => {
  expect(formatDay('2026-11-08')).toBe('8 Nov 2026')
  expect(formatDay('2026-01-02')).toBe('2 Jan 2026')
  expect(formatDay('2026-11-14T00:00:00.000Z')).toBe('14 Nov 2026')
})

it('formatDay names the month in the language chosen after start', () => {
  setLanguage('ru')
  expect(formatDay('2026-11-08')).toContain('нояб.')
})

it('shortRef removes ref namespaces and preserves short names', () => {
  expect(shortRef('refs/heads/main')).toBe('main')
  expect(shortRef('refs/remotes/origin/main')).toBe('origin/main')
  expect(shortRef('main')).toBe('main')
})

it('goalStatsOf lists iterations, tokens and time when the agent reports them', () => {
  const goal = { objective: 'Ship it', status: 'active' } as const
  const labels = (stats: ReturnType<typeof goalStatsOf>): string[] =>
    stats.map(({ label }) => label)
  expect(goalStatsOf(goal)).toEqual([])
  expect(labels(goalStatsOf({ ...goal, iterations: 1 }))).toEqual(['1 iteration'])
  expect(labels(goalStatsOf({ ...goal, iterations: 3 }))).toEqual(['3 iterations'])
  expect(labels(goalStatsOf({ ...goal, tokensUsed: 842, timeUsedSeconds: 42 }))).toEqual([
    '842',
    '42s'
  ])
  expect(labels(goalStatsOf({ ...goal, tokensUsed: 12_400, timeUsedSeconds: 312 }))).toEqual([
    '12.4k',
    '5m 12s'
  ])
  expect(labels(goalStatsOf({ ...goal, tokensUsed: 1_240_000, timeUsedSeconds: 3900 }))).toEqual([
    '1.2M',
    '1h 05m'
  ])
})

it('goalStatsOf sets values in mono and the iteration count as text', () => {
  const stats = goalStatsOf({
    objective: 'Ship it',
    status: 'active',
    iterations: 2,
    tokensUsed: 5,
    timeUsedSeconds: 5
  })
  expect(stats.map(({ mono }) => mono)).toEqual([false, true, true])
})

it('tokensLabel switches unit after rounding', () => {
  expect(tokensLabel(999)).toBe('999')
  expect(tokensLabel(1000)).toBe('1.0k')
  expect(tokensLabel(999_949)).toBe('999.9k')
  expect(tokensLabel(999_950)).toBe('1.0M')
  expect(tokensLabel(999_999)).toBe('1.0M')
})

it('tokensLabel promotes rounded millions to billions', () => {
  expect(tokensLabel(999_949_999)).toBe('999.9M')
  expect(tokensLabel(999_950_000)).toBe('1.0B')
  expect(tokensLabel(999_999_999)).toBe('1.0B')
  expect(tokensLabel(1_250_000_000)).toBe('1.3B')
})

it('formats local reset times with the weekday in the chosen language and midnight as 00', () => {
  const midnight = new Date(2026, 10, 9, 0, 5).toISOString()
  expect(clockTime(midnight)).toBe('00:05')
  expect(dayClockTime(midnight)).toMatch(/^Mon,? 00:05$/)
  expect(dayClockTime(new Date(2026, 10, 9, 9).toISOString())).toMatch(/^Mon,? 09:00$/)
  const tuesday = new Date(2026, 10, 10, 12)
  expect(dayOrTime(midnight, tuesday)).toBe('Mon')
  setLanguage('ru')
  expect(dayClockTime(midnight)).toMatch(/^пн,? 00:05$/)
  expect(dayOrTime(midnight, tuesday)).toBe('пн')
})

it('formats multi-day durations in days and padded hours', () => {
  expect(durationLabel((4 * 24 * 60 + 65) * 60)).toBe('4d 01h')
})

it('keeps Russian durations, tokens and sizes as short as English ones for narrow columns', () => {
  setLanguage('ru')
  expect(durationLabel(5 * 60 + 7)).toBe('5м 07с')
  expect(durationLabel((4 * 24 * 60 + 65) * 60)).toBe('4д 01ч')
  expect(tokensLabel(12_345)).toBe('12.3k')
  expect(sizeLabel(2_500_000)).toBe('2.5 МБ')
})

it('helperLabel names the session and its agent', () => {
  expect(helperLabel('Moly App Icon Prototypes', 'grok')).toBe('Moly App Icon Prototypes (Grok)')
})

it.each([
  [0, '1m'],
  [30, '1m'],
  [61, '1m'],
  [119, '1m'],
  [2700, '45m'],
  [3599, '59m'],
  [3600, '1h'],
  [(23 * 60 + 52) * 60, '23h'],
  [86399, '23h'],
  [(2 * 60 + 59) * 60 + 30, '2h'],
  [86400, '1d'],
  [(2 * 24 + 23) * 3600, '2d'],
  [(6 * 24 + 4) * 3600, '6d']
] as const)('formats a countdown of %s seconds as %s', (seconds, label) => {
  expect(countdownLabel(seconds)).toBe(label)
})

it('formats reply times in the local zone and dates replies on other calendar days', () => {
  const now = new Date(2026, 10, 15, 0, 5)
  expect(messageTimeLabel(new Date(2026, 10, 15, 0, 2).toISOString(), now)).toBe('00:02')
  expect(messageTimeLabel(new Date(2026, 10, 14, 14, 32).toISOString(), now)).toBe('Nov 14, 14:32')
  expect(messageTimeLabel(new Date(2025, 11, 31, 23, 59).toISOString(), now)).toBe('Dec 31, 23:59')
})

it('sizeLabel never shows a size over 50 MB as 50 MB or less', () => {
  expect([
    sizeLabel(50_000_001),
    sizeLabel(50_200_000),
    sizeLabel(50_000_000),
    sizeLabel(60_000_000)
  ]).toEqual(['50.1 MB', '50.2 MB', '50 MB', '60 MB'])
})

it('badgeLabel caps a count at 99+', () => {
  expect(badgeLabel(1)).toBe('1')
  expect(badgeLabel(99)).toBe('99')
  expect(badgeLabel(100)).toBe('99+')
})
