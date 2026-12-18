// @vitest-environment jsdom
import { createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { BoardMenu } from '../../src/renderer/src/components/BoardMenu'
import { BoardStorage } from '../../src/renderer/src/components/BoardStorage'
import { sizeLabel } from '../../src/renderer/src/format'
import { useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import type { StorageAdvice, StorageReport } from '../../src/shared/storage'
import type { AppState } from '../../src/shared/types'
import { button, change, click, get, mockMoly, render } from '../fixtures/dom'

const initial = useMoly.getState()
beforeEach(() => useMoly.setState(initial, true))

const report = (over: Partial<StorageReport> = {}): StorageReport => ({
  bytes: {
    worktrees: 7_100_000_000,
    chats: 1_000_000_000,
    checkpoints: 100_000_000,
    claudeProjects: 6_700_000_000,
    codexSessions: 1_200_000_000
  },
  measuring: false,
  failed: false,
  places: {
    worktrees: '~/molylab/worktrees',
    chats: '~/molylab/accounts',
    checkpoints: '~/Library/Application Support/Moly',
    claudeProjects: '~/.claude/projects',
    codexSessions: '~/.codex/sessions'
  },
  stuckDeletes: [],
  ...over
})

const GB = 1_000_000_000

const advice = (over: Partial<StorageAdvice> = {}): StorageAdvice => ({
  items: [
    {
      kind: 'worktrees',
      bytes: 3.4 * GB,
      targets: [
        { id: 'task-a', bytes: 2 * GB },
        { id: 'task-b', bytes: 1.4 * GB }
      ]
    },
    {
      kind: 'chats',
      bytes: 0.62 * GB,
      targets: [{ id: '/home/molylab/accounts/codex/a/sessions/old.jsonl', bytes: 0.62 * GB }]
    }
  ],
  freed: {},
  checking: false,
  freeing: false,
  ...over
})

function setup(
  value: StorageReport | null,
  o: { advice?: StorageAdvice | null; state?: AppState } = {}
): {
  container: HTMLElement
  openStorage: ReturnType<typeof vi.fn>
  showStorageFolder: ReturnType<typeof vi.fn>
  freeStorage: ReturnType<typeof vi.fn>
  updateSettings: ReturnType<typeof vi.fn>
} {
  const openStorage = vi.fn(async () => undefined)
  const showStorageFolder = vi.fn(async () => undefined)
  const freeStorage = vi.fn(async () => undefined)
  const updateSettings = vi.fn(async () => o.state ?? defaultState())
  mockMoly({ openStorage, showStorageFolder, freeStorage, updateSettings })
  useMoly.setState({
    storage: value,
    storageAdvice: o.advice ?? null,
    state: o.state ?? defaultState()
  })
  return {
    ...render(createElement(BoardStorage)),
    openStorage,
    showStorageFolder,
    freeStorage,
    updateSettings
  }
}

it('asks main to measure on opening and lists each kind with its size', () => {
  const { container, openStorage } = setup(report())
  expect(openStorage).toHaveBeenCalledTimes(1)
  const text = container.textContent ?? ''
  expect(text).toContain(sizeLabel(8_200_000_000))
  for (const kind of [
    'worktrees',
    'chats',
    'checkpoints',
    'claudeProjects',
    'codexSessions'
  ] as const)
    expect(text).toContain(t(`storage.kind.${kind}`))
  expect(text).toContain(t('storage.otherNote'))
  expect(text).not.toContain(t('storage.measuring'))
})

it('shows Measuring next to the old sizes', () => {
  const { container } = setup(report({ measuring: true }))
  expect(container.textContent).toContain(t('storage.measuring'))
  expect(container.textContent).toContain(sizeLabel(8_200_000_000))
})

it('shows Measuring and no sizes before the first measurement finishes', () => {
  const { container } = setup(report({ bytes: {}, measuring: true }))
  expect(container.textContent).toContain(t('storage.measuring'))
  expect(container.textContent).not.toContain('GB')
})

it('with nothing to free offers only Show, never a delete control', async () => {
  const { container, showStorageFolder } = setup(report(), { advice: advice({ items: [] }) })
  const buttons = [...container.querySelectorAll('button:not([role="switch"])')]
  expect(buttons).toHaveLength(5)
  expect(container.textContent).toContain(t('storage.nothingToFree'))
  expect(buttons.every((one) => one.textContent === t('storage.show'))).toBe(true)
  await click(button(container, t('storage.showTitle', { kind: t('storage.kind.claudeProjects') })))
  expect(showStorageFolder).toHaveBeenCalledWith('claudeProjects')
})

it('says when the last measurement failed', () => {
  const { container } = setup(report({ failed: true }))
  expect(container.textContent).toContain(t('storage.measureFailed'))
})

it('shows a folder with nothing in it as empty, not as a size', () => {
  const { container } = setup(report({ bytes: { worktrees: 0, chats: 0, checkpoints: 0 } }))
  const text = container.textContent ?? ''
  expect(text).toContain(t('storage.nothing'))
  expect(text).toContain(t('storage.empty'))
  expect(text).not.toContain('KB')
})

const freeSection = (container: HTMLElement): HTMLElement =>
  get(container, `section[aria-label="${t('storage.freeTitle')}"]`)

it('lists what can be freed with its size and a plain reason', () => {
  const { container } = setup(report(), { advice: advice() })
  expect(container.textContent).toContain(t('storage.canBeFreed', { size: sizeLabel(4.02 * GB) }))
  const text = freeSection(container).textContent ?? ''
  expect(text).toContain(t('storage.advice.worktrees.many', { count: 2 }))
  expect(text).toContain(t('storage.why.worktrees', { days: 14 }))
  expect(text).toContain(sizeLabel(3.4 * GB))
  expect(text).toContain(t('storage.advice.chats', { days: 30 }))
  expect(text).toContain(t('storage.why.chats'))
})

it('asks inline before freeing one item, naming what goes and where, and sends exactly its targets', async () => {
  const { container, freeStorage } = setup(report(), { advice: advice() })
  const section = freeSection(container)
  const [, chats] = [...section.querySelectorAll('li')]
  await click(button(chats, t('storage.freeUp')))
  expect(chats.textContent).toContain(t('storage.confirm.chats', { size: sizeLabel(0.62 * GB) }))
  await click(button(chats, t('storage.cancel')))
  expect(freeStorage).not.toHaveBeenCalled()
  await click(button(chats, t('storage.freeUp')))
  await click(button(chats, t('storage.move')))
  expect(freeStorage).toHaveBeenCalledWith([
    { kind: 'chats', ids: ['/home/molylab/accounts/codex/a/sessions/old.jsonl'] }
  ])
})

it('deletes worktrees for good only after its own confirmation', async () => {
  const { container, freeStorage } = setup(report(), { advice: advice() })
  const [worktrees] = [...freeSection(container).querySelectorAll('li')]
  await click(button(worktrees, t('storage.freeUp')))
  expect(worktrees.textContent).toContain(
    t('storage.confirm.worktrees', { size: sizeLabel(3.4 * GB) })
  )
  await click(button(worktrees, t('storage.delete')))
  expect(freeStorage).toHaveBeenCalledWith([{ kind: 'worktrees', ids: ['task-a', 'task-b'] }])
})

it('Free up all confirms once with the total', async () => {
  const { container, freeStorage } = setup(report(), { advice: advice() })
  const section = freeSection(container)
  await click(button(section, t('storage.freeUpAll')))
  expect(section.textContent).toContain(t('storage.freeAllConfirm', { size: sizeLabel(4.02 * GB) }))
  const confirm = [...section.querySelectorAll('header button')].find(
    (one) => one.textContent === t('storage.freeUp')
  )
  if (!(confirm instanceof HTMLButtonElement)) throw new Error('Missing confirm')
  await click(confirm)
  expect(freeStorage).toHaveBeenCalledWith([
    { kind: 'worktrees', ids: ['task-a', 'task-b'] },
    { kind: 'chats', ids: ['/home/molylab/accounts/codex/a/sessions/old.jsonl'] }
  ])
})

it('keeps freed chats in their place, struck through as in the Trash, and says how to get the space back', () => {
  const { worktrees, chats } = Object.fromEntries(advice().items.map((item) => [item.kind, item]))
  const { container } = setup(report(), {
    advice: advice({ items: [worktrees], freed: { chats: chats.targets } })
  })
  const rows = [...freeSection(container).querySelectorAll('li')]
  expect(rows.map((row) => row.textContent)).toEqual([
    expect.stringContaining(t('storage.advice.worktrees.many', { count: 2 })),
    t('storage.advice.chats', { days: 30 }) +
      t('storage.why.chats') +
      sizeLabel(0.62 * GB) +
      t('storage.inTrash')
  ])
  expect(freeSection(container).textContent).toContain(t('storage.trashNote'))
})

it('keeps automatic cleanup off by default and turns it on with its age and kinds', async () => {
  const { container, updateSettings } = setup(report(), { advice: advice() })
  const toggle = get(container, 'button[role="switch"]')
  expect(toggle.getAttribute('aria-checked')).toBe('false')
  expect(container.textContent).toContain(t('storage.auto.off'))
  await click(toggle)
  expect(updateSettings).toHaveBeenCalledWith({
    autoCleanup: { on: true, ageDays: 14, kinds: ['worktrees', 'packages'] }
  })
})

it('shows the last cleanup and what went even after it was turned off', async () => {
  const state = defaultState()
  state.lastCleanup = {
    at: '2026-11-14T09:00:00.000Z',
    bytes: 0.5 * GB,
    items: ['Worktree · Fix login redirect'],
    more: 0
  }
  const { container } = setup(report(), { advice: advice(), state })
  expect(container.textContent).toContain(t('storage.auto.off'))
  expect(container.textContent).toContain(
    t('storage.auto.lastFreed', { day: '14 Nov 2026', size: sizeLabel(0.5 * GB) })
  )
  await click(button(container, t('storage.auto.show')))
  expect(container.textContent).toContain('Worktree · Fix login redirect')
})

it('shows the age, the kinds and the last cleanup with what went', async () => {
  const state = defaultState()
  state.settings.autoCleanup = { on: true, ageDays: 30, kinds: ['chats'] }
  state.lastCleanup = {
    at: '2026-11-14T09:00:00.000Z',
    bytes: 1.2 * GB,
    items: ['~/molylab/accounts/codex/a/sessions/old.jsonl'],
    more: 2
  }
  const { container, updateSettings } = setup(report(), { advice: advice(), state })
  expect(container.textContent).toContain(
    t('storage.auto.lastFreed', { day: '14 Nov 2026', size: sizeLabel(1.2 * GB) })
  )
  await click(button(container, t('storage.auto.show')))
  expect(container.textContent).toContain('~/molylab/accounts/codex/a/sessions/old.jsonl')
  expect(container.textContent).toContain(t('storage.auto.more.many', { count: 2 }))
  await change(get(container, 'select'), '60')
  expect(updateSettings).toHaveBeenLastCalledWith({
    autoCleanup: { on: true, ageDays: 60, kinds: ['chats'] }
  })
  const packages = [...container.querySelectorAll('label')].find(
    (label) => label.textContent === t('storage.auto.kind.packages')
  )
  await click(get(packages ?? container, 'input'))
  expect(updateSettings).toHaveBeenLastCalledWith({
    autoCleanup: { on: true, ageDays: 30, kinds: ['chats', 'packages'] }
  })
})

it('the Storage menu item shows what can be freed, only when there is some', () => {
  const state = defaultState()
  mockMoly({})
  useMoly.setState({ state, storageAdvice: advice() })
  const { container } = render(createElement(BoardMenu, { state }))
  const storage = button(container, t('boardMenu.storage') + sizeLabel(4.02 * GB))
  expect(storage).toBeTruthy()
  useMoly.setState({ storageAdvice: advice({ items: [] }) })
  const empty = render(createElement(BoardMenu, { state })).container
  expect(button(empty, t('boardMenu.storage')).textContent).toBe(t('boardMenu.storage'))
})

it('names the deleted items Windows would not recycle, and says nothing when there are none', () => {
  const held = '~/molylab/held-deletes/slot/pack'
  expect(setup(report()).container.textContent).not.toContain(t('storage.stuckDeletes'))
  const { container } = setup(report({ stuckDeletes: [held] }))
  expect(container.textContent).toContain(t('storage.stuckDeletes'))
  expect(container.textContent).toContain(held)
})
