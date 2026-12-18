// @vitest-environment jsdom
import { act, createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { t } from '../../src/renderer/src/strings/t'
import { SkillsScreen } from '../../src/renderer/src/components/skills/SkillsScreen'
import { useMoly } from '../../src/renderer/src/store'
import {
  button,
  click,
  flush,
  mockMoly,
  render,
  clickSkillsSidebar,
  openInSkillsSidebar
} from '../fixtures/dom'

async function typeRemote(container: HTMLElement, value: string): Promise<void> {
  const input = container.querySelector('input')
  if (!input) throw new Error('Missing remote input')
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

const read = vi.fn()
const now = vi.fn()
const restore = vi.fn()
const configure = vi.fn()
const snapshot = {
  remote: 'git@example.com:owner/skills.git',
  pushError: null,
  excluded: [],
  lastBackup: '2026-11-14T10:00:00Z',
  versions: [
    { id: 'a', time: '2026-11-14T10:00:00Z', count: 2, reason: 'Added alpha' },
    { id: 'b', time: '2026-11-13T10:00:00Z', count: 1, reason: 'Manual backup' }
  ]
}
beforeEach(() => {
  useMoly.setState({ ...useMoly.getInitialState(), skillsPage: 'library' }, true)
  read.mockReset().mockResolvedValue(snapshot)
  now.mockReset().mockResolvedValue(undefined)
  restore.mockReset().mockResolvedValue({ updated: 1, edited: ['kept'], failed: [], kept: [] })
  configure.mockReset().mockResolvedValue(undefined)
  mockMoly({
    readSkillBackup: read,
    backUpSkills: now,
    restoreSkillBackup: restore,
    configureSkillBackup: configure
  })
})

it('opens Backup and shows remote, last backup, includes, actions and history', async () => {
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await clickSkillsSidebar(container, 'Backup')
  expect(openInSkillsSidebar(container)).toEqual(['Backup'])
  expect(container.querySelector('section h2')?.textContent).toBe('Backup')
  expect(container.textContent).toContain(snapshot.remote)
  expect(container.textContent).toContain('Skills, sources, tags and presets.')
  expect(container.textContent).toContain('Restoring saves the current library as a version first.')
  const rows = container.querySelectorAll('tbody tr')
  expect(container.textContent).not.toContain('Left out of backup')
  expect(rows).toHaveLength(2)
  expect(rows[0].textContent).toContain('2 skillsAdded alphaCurrent')
  expect(rows[1].textContent).toContain('1 skillManual backupRestore')
  await click(button(container, 'Back up now'))
  expect(now).toHaveBeenCalledOnce()
  await click(button(container, 'Restore'))
  expect(restore).toHaveBeenCalledWith('b')
  expect(container.textContent).toContain(
    'The previous library is saved as a version. 1 copy updated 1 edited copy kept'
  )
  expect(container.textContent).not.toContain('could not be refreshed')
  expect(read).toHaveBeenCalledTimes(3)
})

it('allows remote setup from the empty state', async () => {
  read.mockResolvedValue({
    remote: null,
    lastBackup: null,
    pushError: null,
    excluded: [],
    versions: []
  })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await clickSkillsSidebar(container, 'Backup')
  expect(container.textContent).toContain('No library versions yet.')
  expect(button(container, 'Back up now').disabled).toBe(true)
  await typeRemote(container, snapshot.remote)
  await click(button(container, 'Set remote'))
  expect(configure).toHaveBeenCalledWith(snapshot.remote)
})

it('shows retryable load errors and keeps history available after a push failure', async () => {
  read.mockRejectedValueOnce(new Error('Cannot read backup'))
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await clickSkillsSidebar(container, 'Backup')
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('Cannot read backup')
  await click(button(container, 'Retry'))
  now.mockRejectedValueOnce(new Error('Saved locally; remote unavailable'))
  await click(button(container, 'Back up now'))
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('Saved locally')
  expect(container.querySelectorAll('tbody tr')).toHaveLength(2)
})

it('lets the user correct a configured remote after a failure', async () => {
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await clickSkillsSidebar(container, 'Backup')
  await click(button(container, 'Change remote'))
  expect(container.querySelector('input')?.value).toBe(snapshot.remote)
  await click(button(container, 'Set remote'))
  expect(configure).toHaveBeenCalledWith(snapshot.remote)
})

it.each([
  { updated: 0, edited: [], failed: [], detail: '' },
  {
    updated: 2,
    edited: ['a', 'b'],
    failed: [{ path: 'c', message: 'failed' }],
    detail: '2 copies updated 2 edited copies kept 1 copy could not be refreshed'
  },
  {
    updated: 0,
    edited: [],
    failed: [
      { path: 'a', message: 'failed' },
      { path: 'b', message: 'failed' }
    ],
    detail: '2 copies could not be refreshed'
  }
])(
  'always reports the restored version and pluralizes nonzero refresh counts: $detail',
  async ({ detail, ...result }) => {
    restore.mockResolvedValue({ kept: [], ...result })
    const { container } = render(createElement(SkillsScreen))
    await flush()
    await clickSkillsSidebar(container, 'Backup')
    await click(button(container, 'Restore'))
    const notice = container.querySelector('[role="status"]')?.textContent
    expect(notice).toContain('Restored version: ')
    expect(notice).toContain('The previous library is saved as a version.')
    expect(notice).toContain(detail)
    expect(notice).not.toContain('0 copies')
  }
)

it('keeps failed setup editable, disables backup and shows the first local version', async () => {
  read.mockResolvedValue({
    remote: null,
    lastBackup: null,
    pushError: null,
    excluded: [],
    versions: []
  })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await clickSkillsSidebar(container, 'Backup')
  await typeRemote(container, snapshot.remote)
  configure.mockImplementationOnce(async () => {
    read.mockResolvedValue({
      remote: null,
      lastBackup: null,
      pushError: null,
      excluded: [],
      versions: [snapshot.versions[0]]
    })
    throw new Error(
      'Backup is not set up: the remote could not be reached or the first push failed.'
    )
  })
  await click(button(container, 'Set remote'))
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('Backup is not set up')
  expect(container.querySelector('input')?.disabled).toBe(false)
  expect(container.querySelector('input')?.value).toBe(snapshot.remote)
  expect(button(container, 'Back up now').disabled).toBe(true)
  expect(container.querySelectorAll('tbody tr')).toHaveLength(1)
})

it('shows an automatic push failure from the backup snapshot', async () => {
  read.mockResolvedValue({
    ...snapshot,
    pushError: 'The version is saved locally, but could not be pushed.'
  })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await clickSkillsSidebar(container, 'Backup')
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    'The version is saved locally, but could not be pushed.'
  )
})

it('shows the push failure once when the snapshot and manual backup report the same error', async () => {
  const pushError = t('skillBackup.pushFailed')
  read.mockResolvedValue({ ...snapshot, pushError })
  now.mockRejectedValueOnce(new Error(pushError))
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await clickSkillsSidebar(container, 'Backup')
  expect(container.querySelector('.skills-note[role="alert"]')?.textContent).toBe(pushError)
  await click(button(container, 'Back up now'))
  expect(container.textContent?.split(pushError)).toHaveLength(2)
})

it('refreshes push failures and exclusions on skills events and unsubscribes on close', async () => {
  let receive: ((event: import('../../src/shared/types').MolyEvent) => void) | undefined
  const unsubscribe = vi.fn()
  window.moly.onEvent = (listener) => {
    receive = listener
    return unsubscribe
  }
  const { BackupView } = await import('../../src/renderer/src/components/skills/BackupView')
  const { container, unmount } = render(createElement(BackupView, { refresh: async () => {} }))
  await flush()
  const publish = async (): Promise<void> => {
    await act(async () =>
      receive?.({ type: 'skill-updates', snapshot: await window.moly.readSkillUpdates() })
    )
  }
  const pushError = t('skillBackup.pushFailed')
  const message = 'The path beta/git~1 has a name library backup does not support.'
  read.mockResolvedValue({
    ...snapshot,
    pushError,
    excluded: [
      { name: 'beta', message },
      { name: 'gamma', message }
    ]
  })
  await publish()
  expect(container.textContent).toContain(pushError)
  const excluded = 'Left out of backup because a file name is not supported: beta, gamma.'
  expect(
    [...container.querySelectorAll('.skills-note[role="alert"]')].map((note) => note.textContent)
  ).toEqual([pushError, excluded])
  expect(container.textContent).not.toContain(message)
  read.mockResolvedValue({ ...snapshot, excluded: [] })
  await publish()
  expect(container.textContent).not.toContain(pushError)
  expect(container.textContent).not.toContain('Left out of backup')
  unmount()
  expect(unsubscribe).toHaveBeenCalledOnce()
})

it('names the left-out skills kept during restore', async () => {
  restore.mockResolvedValue({ updated: 0, edited: [], failed: [], kept: ['beta', 'gamma'] })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await clickSkillsSidebar(container, 'Backup')
  await click(button(container, 'Restore'))
  expect(container.querySelector('[role="status"]')?.textContent).toContain(
    'Kept left-out skills unchanged: beta, gamma.'
  )
})
