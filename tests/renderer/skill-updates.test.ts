// @vitest-environment jsdom
import { createElement } from 'react'
import { expect, it, vi } from 'vitest'
import { UpdatesView } from '../../src/renderer/src/components/skills/UpdatesView'
import type {
  SkillRefreshResult,
  SkillUpdatesSnapshot,
  SkillsSnapshot
} from '../../src/shared/types'
import { render, mockMoly, click, button } from '../fixtures/dom'
import { target } from '../fixtures/skills'

const updates: SkillUpdatesSnapshot = {
  mode: 'notify',
  autoUpdated: [],
  checking: false,
  lastCheck: '2026-11-14T12:00:00Z',
  errors: [],
  results: {},
  updates: [
    {
      name: 'git-skill',
      kind: 'git',
      oldVersion: 'abc1234',
      newVersion: 'def5678',
      before: 'Old instructions',
      after: 'New instructions'
    },
    {
      name: 'local-skill',
      kind: 'folder',
      oldVersion: 'oldhash',
      newVersion: 'newhash',
      before: 'Old local',
      after: 'New local'
    }
  ]
}
const data: SkillsSnapshot = {
  packs: [],
  packErrors: [],
  presets: [],
  skillFlows: [],
  skills: [
    {
      name: 'git-skill',
      description: '',
      tags: [],
      source: {
        kind: 'git',
        url: 'https://host/repo',
        ref: 'main',
        subpath: '',
        commit: 'abc1234'
      },
      addedAt: '2026-11-14T00:00:00.000Z'
    }
  ],
  scopes: [
    {
      scope: { kind: 'base' },
      label: 'Base',
      targets: [
        target('base:claude', 'claude', '/base/skills', {
          'git-skill': 'edited',
          'local-skill': 'outdated'
        })
      ]
    }
  ]
}
it('shows versions, a SKILL.md diff, re-import, edited decisions and failed-placement Retry', async () => {
  const update = vi.fn(async () => ({ updated: 1, edited: [], failed: [] })),
    refresh = vi.fn()
  mockMoly({
    updateSkill: update,
    readSkillEdits: async () => [
      { path: 'SKILL.md', before: 'old', after: 'edited', beforeMode: false, afterMode: false }
    ]
  })
  const { container } = render(createElement(UpdatesView, { data, updates, refresh }))
  expect(container.textContent).toContain('abc1234 → def5678')
  expect(container.textContent).toContain('Edited copies need a decision')
  await click(button(container, 'Changes · git-skill'))
  expect(container.querySelector('.diff-lines > .removed')?.textContent).toBe('- Old instructions')
  expect(container.querySelector('.diff-lines > .added')?.textContent).toBe('+ New instructions')
  await click(button(container, 'Close'))
  await click(button(container, 'Update · git-skill'))
  expect(update).toHaveBeenCalledWith('git-skill')
  await click(button(container, 'Re-import · local-skill'))
  expect(update).toHaveBeenCalledWith('local-skill')
  await click(button(container, 'Review · git-skill · Base · Claude'))
  expect(container.querySelector('dialog')?.textContent).toContain('Base')
  await click(button(container, 'Keep the edit'))
  await click(button(container, 'Retry · local-skill · Base · Claude'))
  expect(update).toHaveBeenLastCalledWith('local-skill')
  expect(refresh).toHaveBeenCalledTimes(3)
})
it('checks on demand, saves each mode and warns about automatic instructions', async () => {
  const check = vi.fn(async () => updates),
    mode = vi.fn(async () => updates),
    refresh = vi.fn()
  mockMoly({ checkSkillUpdates: check, setSkillUpdateMode: mode })
  const { container, rerender } = render(createElement(UpdatesView, { data, updates, refresh }))
  await click(button(container, 'Check now'))
  expect(check).toHaveBeenCalledOnce()
  for (const [label, value] of [
    ['Only when I ask', 'off'],
    ['Tell me', 'notify'],
    ['Update automatically', 'auto']
  ]) {
    await click(button(container, label))
    expect(mode).toHaveBeenLastCalledWith(value)
  }
  rerender(
    createElement(UpdatesView, {
      data,
      updates: { ...updates, mode: 'auto' },
      refresh
    })
  )
  expect(container.textContent).toContain('New versions change what agents are told to do.')
  expect(container.textContent).toContain('Edited copies are never touched.')
})
it('keeps check errors visible and prevents duplicate actions while busy', async () => {
  const check = Promise.withResolvers<SkillUpdatesSnapshot>()
  mockMoly({ checkSkillUpdates: () => check.promise })
  const refresh = vi.fn()
  const { container, rerender } = render(createElement(UpdatesView, { data, updates, refresh }))
  await click(button(container, 'Check now'))
  expect(button(container, 'Check now').disabled).toBe(true)
  rerender(createElement(UpdatesView, { data, updates: { ...updates, checking: true }, refresh }))
  expect(button(container, 'Checking…').disabled).toBe(true)
  const { act } = await import('react')
  await act(async () => check.reject(new Error('Check failed')))
  expect(container.textContent).toContain('Check failed')
})

it('never says everything is current while edited or failed copies remain', () => {
  const checked = { ...updates, updates: [] }
  const { container, rerender } = render(
    createElement(UpdatesView, { data, updates: checked, refresh: vi.fn() })
  )
  expect(container.textContent).not.toContain('Everything is up to date.')
  rerender(
    createElement(UpdatesView, {
      data: { presets: [], skillFlows: [], skills: [], scopes: [], packs: [], packErrors: [] },
      updates: {
        ...checked,
        results: {
          alpha: {
            updated: 0,
            edited: [],
            failed: [{ path: '/missing/alpha', message: 'Project missing' }]
          }
        }
      },
      refresh: vi.fn()
    })
  )
  expect(container.textContent).not.toContain('Everything is up to date.')
  expect(container.textContent).toContain('Project missing')
})

it.each([
  [1, [], 'git-skill updated: 1 copy refreshed'],
  [2, ['/edited/a'], 'git-skill updated: 2 copies refreshed, 1 edited copy needs a decision'],
  [
    0,
    ['/edited/a', '/edited/b'],
    'git-skill updated: 0 copies refreshed, 2 edited copies need a decision'
  ]
] as const)(
  'reports the manual update result for %s refreshed copies',
  async (updated, edited, expected) => {
    mockMoly({ updateSkill: async () => ({ updated, edited, failed: [] }) })
    const { container } = render(createElement(UpdatesView, { data, updates, refresh: vi.fn() }))
    await click(button(container, 'Update · git-skill'))
    expect(container.querySelector('[role="status"]')?.textContent).toBe(expected)
  }
)

it.each([
  [['git-skill'], '1 skill updated automatically, 1 edited copy needs a decision'],
  [['git-skill', 'local-skill'], '2 skills updated automatically, 1 edited copy needs a decision']
])('reports automatic updates with edited placements', (autoUpdated, expected) => {
  const { container } = render(
    createElement(UpdatesView, {
      data,
      updates: { ...updates, mode: 'auto', autoUpdated: autoUpdated as string[] },
      refresh: vi.fn()
    })
  )
  expect(container.querySelector('[role="status"]')?.textContent).toBe(expected)
})

it('keeps Check now while an update runs and uses Checking only for a check', async () => {
  const { act } = await import('react')
  const update = Promise.withResolvers<SkillRefreshResult>()
  mockMoly({ updateSkill: () => update.promise })
  const { container, rerender } = render(
    createElement(UpdatesView, { data, updates, refresh: vi.fn() })
  )
  await click(button(container, 'Update · git-skill'))
  expect(button(container, 'Check now').disabled).toBe(true)
  expect(container.textContent).not.toContain('Checking…')
  await act(async () => update.resolve({ updated: 1, edited: [], failed: [] }))
  rerender(
    createElement(UpdatesView, { data, updates: { ...updates, checking: true }, refresh: vi.fn() })
  )
  expect(button(container, 'Checking…').disabled).toBe(true)
})

it('shows the folder source with just Re-import and places git diffs directly beneath their row', async () => {
  const withSource: SkillsSnapshot = {
    ...data,
    skills: [
      {
        name: 'local-skill',
        description: '',
        tags: [],
        source: { kind: 'folder', path: '/source/local-skill' },
        addedAt: '2026-11-14T00:00:00.000Z'
      }
    ]
  }
  const { container } = render(
    createElement(UpdatesView, { data: withSource, updates, refresh: vi.fn() })
  )
  const folderRow = button(container, 'Re-import · local-skill').closest('.skills-update-row')
  expect(folderRow?.querySelector('code')?.textContent).toBe('/source/local-skill')
  expect(folderRow?.querySelectorAll('button')).toHaveLength(1)
  expect(folderRow?.querySelector('p')?.textContent).toBe(
    'You edited it in its own folder after adding it'
  )
  const gitRow = button(container, 'Changes · git-skill').closest('.skills-update-row')
  await click(button(container, 'Changes · git-skill'))
  expect(gitRow?.nextElementSibling?.id).toBe('skill-update-preview')
  expect(gitRow?.parentElement?.className).toBe('skills-update-table')
})

it('keeps failed copy details inside the out of date table', () => {
  const { container } = render(
    createElement(UpdatesView, {
      data,
      updates: {
        ...updates,
        results: {
          'local-skill': {
            updated: 0,
            edited: [],
            failed: [{ path: '/missing/local-skill', message: 'Restore the project' }]
          }
        }
      },
      refresh: vi.fn()
    })
  )
  const row = button(container, 'Retry · local-skill · /missing/local-skill').closest(
    '.skills-update-row'
  )
  expect(row?.textContent).toContain('Restore the project')
  expect(row?.parentElement?.className).toBe('skills-update-table')
})

it('reviews the line diff and saves an edited copy from Updates into the library', async () => {
  const readSkillEdits = vi.fn(async () => [
    { path: 'SKILL.md', before: 'Old', after: 'Edited', beforeMode: false, afterMode: false }
  ])
  const saveSkillEdits = vi.fn(async () => ({ updated: 1, edited: [], failed: [] }))
  const refresh = vi.fn(async () => {})
  mockMoly({ readSkillEdits, saveSkillEdits })
  const { container } = render(createElement(UpdatesView, { data, updates, refresh }))
  await click(button(container, 'Review · git-skill · Base · Claude'))
  expect(readSkillEdits).toHaveBeenCalledWith('git-skill', 'base:claude')
  expect(container.querySelector('.skill-diff .removed')?.textContent).toBe('- Old')
  expect(container.querySelector('.skill-diff .added')?.textContent).toBe('+ Edited')
  await click(button(container, 'Save as library version'))
  expect(saveSkillEdits).toHaveBeenCalledWith('git-skill', 'base:claude')
  expect(refresh).toHaveBeenCalledOnce()
  expect(container.querySelector('dialog')).toBeNull()
  expect(container.querySelector('[role="status"]')?.textContent).toContain('git-skill')
})

it('keeps an orphaned edited copy out of the library save and replacement decision', async () => {
  const placeSkill = vi.fn()
  const saveSkillEdits = vi.fn()
  mockMoly({ placeSkill, saveSkillEdits })
  const { container } = render(
    createElement(UpdatesView, {
      data: { ...data, skills: [] },
      updates,
      refresh: vi.fn(async () => {})
    })
  )
  await click(button(container, 'Review · git-skill · Base · Claude'))
  expect(container.querySelector('dialog[open]')).not.toBeNull()
  expect(button(container, 'Move to trash').disabled).toBe(false)
  expect(container.querySelector('dialog')?.textContent).not.toContain('Save as library version')
  expect(container.querySelector('dialog')?.textContent).not.toContain('Replace with library')
  expect(placeSkill).not.toHaveBeenCalled()
  expect(saveSkillEdits).not.toHaveBeenCalled()
})

it('shows no markdown changes when only the trailing newline changes', async () => {
  const { container } = render(
    createElement(UpdatesView, {
      data,
      updates: {
        ...updates,
        updates: updates.updates.map((item) => ({
          ...item,
          before: 'Instructions',
          after: 'Instructions\n'
        }))
      },
      refresh: vi.fn()
    })
  )
  await click(button(container, 'Changes · git-skill'))
  expect(container.querySelector('#skill-update-preview')?.textContent).toContain(
    'SKILL.md is unchanged. Other files changed at the source.'
  )
  expect(container.querySelector('#skill-update-preview pre')).toBeNull()
})
