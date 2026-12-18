// @vitest-environment jsdom
import { act, Fragment, createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SkillsScreen } from '../../src/renderer/src/components/skills/SkillsScreen'
import { scopeKey, type SkillsSnapshot } from '../../src/shared/types'
import {
  button,
  change,
  click,
  flush,
  get,
  mockMoly,
  clickSkillsSidebar,
  openInSkillsSidebar,
  skillsSidebar,
  render as renderDom,
  stubResizeObserver,
  stubScrollIntoView
} from '../fixtures/dom'
import { target } from '../fixtures/skills'
import { SettingsTitle } from '../../src/renderer/src/components/SettingsTitle'
import { defaultState } from '../../src/main/store'
import { openSkillsPage, useMoly } from '../../src/renderer/src/store'

const snapshot: SkillsSnapshot = {
  packs: [],
  packErrors: [],
  presets: [],
  skillFlows: [],
  skills: [
    {
      name: 'alpha',
      description: 'Review changes',
      tags: ['quality'],
      source: { kind: 'folder', path: '/source/alpha' },
      addedAt: '2026-11-14T00:00:00.000Z'
    },
    {
      name: 'beta',
      description: 'Write tests',
      tags: [],
      source: {
        kind: 'git',
        url: 'https://example.test/skills',
        ref: 'main',
        subpath: '',
        commit: 'abc'
      },
      addedAt: '2026-11-14T00:00:00.000Z'
    }
  ],
  scopes: [
    {
      scope: { kind: 'base' },
      label: 'Base',
      targets: [
        target(
          'base:claude',
          'claude',
          '/base/claude/skills',
          { alpha: 'current', beta: 'absent' },
          [
            {
              name: 'outside',
              description: 'External skill',
              path: '/base/claude/skills/outside',
              key: 'outside',
              hash: 'outside'
            }
          ]
        ),
        target('base:codex', 'codex', '/base/codex/skills', { alpha: 'edited', beta: 'absent' })
      ]
    },
    {
      scope: { kind: 'space', spaceId: 'shared' },
      label: 'Shared',
      targets: [target('space:shared:grok', 'grok', '/home/shared/.agents/skills')]
    },
    {
      scope: { kind: 'space', spaceId: 'own' },
      label: 'Own',
      targets: [
        target(
          'space:own:claude',
          'claude',
          '/own/skills',
          { alpha: 'outdated', beta: 'foreign' },
          [
            {
              name: 'beta',
              description: 'Existing beta',
              path: '/own/skills/beta',
              key: 'beta',
              hash: 'beta'
            }
          ]
        ),
        target('space:own:codex', 'codex', '/own/codex/skills'),
        target('space:own:grok', 'grok', '/home/own/.agents/skills')
      ]
    },
    { scope: { kind: 'project', projectId: 'project' }, label: 'Project', targets: [] }
  ]
}
const placeSkill = vi.fn()
const removeSkill = vi.fn()
beforeEach(() => {
  vi.resetAllMocks()
  stubResizeObserver()
  useMoly.setState(
    { ...useMoly.getInitialState(), settingsView: 'config', skillsPage: 'library' },
    true
  )
  mockMoly({
    readSkillEdits: async () => [
      { path: 'SKILL.md', before: 'old', after: 'edited', beforeMode: false, afterMode: false }
    ],
    readSkills: async () => structuredClone(snapshot),
    placeSkill,
    removeSkill,
    listConfigScopes: async () => [],
    readConfig: async () => []
  })
})
afterEach(() => act(() => useMoly.setState(useMoly.getInitialState(), true)))
function deferredReads(): {
  reads: PromiseWithResolvers<SkillsSnapshot>[]
  readSkills: ReturnType<typeof vi.fn<() => Promise<SkillsSnapshot>>>
} {
  const reads: PromiseWithResolvers<SkillsSnapshot>[] = []
  const readSkills = vi.fn(() => {
    const read = Promise.withResolvers<SkillsSnapshot>()
    reads.push(read)
    return read.promise
  })
  return { reads, readSkills }
}
function render(node: ReactNode): ReturnType<typeof renderDom> {
  return renderDom(
    createElement(
      Fragment,
      null,
      createElement('header', null, createElement(SettingsTitle, { state: defaultState() })),
      node
    )
  )
}
const card = (container: HTMLElement, name: string): HTMLElement | undefined =>
  [...container.querySelectorAll('article')].find((article) =>
    article.querySelector('h3')?.textContent?.startsWith(name)
  )
it('opens the library with cards, tags, sources, placements, search and usage filters', async () => {
  const { container } = render(createElement(SkillsScreen))
  await flush()
  expect(container.querySelectorAll('article')).toHaveLength(2)
  const alpha = card(container, 'alpha')
  expect(alpha?.textContent).toContain('Review changes')
  expect(alpha?.textContent).toContain('quality')
  expect(alpha?.textContent).toContain('/source/alpha')
  expect(alpha?.textContent).toContain('Base')
  expect(alpha?.textContent).toContain('Own')
  await click(button(container, 'In use'))
  expect(container.querySelectorAll('article')).toHaveLength(1)
  await click(button(container, 'Not in use'))
  expect(container.querySelector('article')?.textContent).toContain('beta')
  await click(button(container, 'All'))
  await change(get(container, 'input'), 'REVIEW')
  expect(container.querySelectorAll('article')).toHaveLength(1)
  await change(get(container, 'input'), 'missing')
  expect(container.textContent).toContain('No skills match.')
})
it('scrolls to the New skills section when the page opens at it', async () => {
  const scroll = stubScrollIntoView()
  openSkillsPage(scopeKey({ kind: 'base' }), 'new-skills')
  const { container } = render(createElement(SkillsScreen))
  await flush()
  expect(scroll.mock.contexts[0]).toBe(container.querySelector('#new-skills'))
  expect(useMoly.getState().skillsSection).toBeNull()
})
it('shows both vendor switches, states and foreign skills without mutation controls', async () => {
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'Base'))
  expect(container.querySelectorAll('[role="switch"]')).toHaveLength(2)
  expect(container.textContent).toContain('Edited')
  expect(container.textContent).toContain('/base/codex/skills')
  expect(container.textContent).toContain('New skills')
  expect(container.textContent).toContain('External skill')
  expect(button(container, 'alpha · On here').getAttribute('aria-checked')).toBe('true')
  await click(button(container, 'Own'))
  expect(container.textContent).toContain('Out of date')
  expect(button(container, 'beta · On here').disabled).toBe(false)
  placeSkill.mockResolvedValue({ state: 'current', path: '/placed', skipped: [] })
  await click(button(container, 'beta · On here'))
  expect(placeSkill).not.toHaveBeenCalled()
  expect(container.querySelector('.skills-decision')?.textContent).toContain(
    'Replace the unmanaged beta in Own · Claude?'
  )
  await click(button(container, 'Cancel'))
  expect(placeSkill).not.toHaveBeenCalled()
  expect(removeSkill).not.toHaveBeenCalled()
})
it('turns a skill off for both agents with one switch and on again for both', async () => {
  const data = structuredClone(snapshot)
  data.scopes[0].targets[1].states.alpha = 'current'
  mockMoly({ readSkills: async () => structuredClone(data), placeSkill, removeSkill })
  removeSkill.mockResolvedValue({ state: 'absent', path: '/removed', skipped: [] })
  placeSkill.mockResolvedValue({ state: 'current', path: '/placed', skipped: [] })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'Base'))
  expect(container.textContent).not.toContain('only')
  await click(button(container, 'alpha · On here'))
  expect(removeSkill.mock.calls).toEqual([
    ['alpha', 'base:claude', false],
    ['alpha', 'base:codex', false]
  ])
  expect(placeSkill).not.toHaveBeenCalled()
  await click(button(container, 'beta · On here'))
  expect(placeSkill.mock.calls).toEqual([
    ['beta', 'base:claude', false],
    ['beta', 'base:codex', false]
  ])
})
it.each([
  ['Claude', 'current', 'absent'],
  ['Codex', 'absent', 'outdated']
] as const)('shows %s only and reads the switch as on', async (agent, claude, codex) => {
  const data = structuredClone(snapshot)
  data.scopes[0].targets[0].states.beta = claude
  data.scopes[0].targets[1].states.beta = codex
  mockMoly({ readSkills: async () => structuredClone(data), placeSkill, removeSkill })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'Base'))
  expect(container.textContent).toContain(`${agent} only`)
  expect(button(container, 'beta · On here').getAttribute('aria-checked')).toBe('true')
})
it('opens the replace decision for a not-managed folder and places nothing else', async () => {
  const data = structuredClone(snapshot)
  data.scopes[0].targets[0].states.beta = 'foreign'
  mockMoly({ readSkills: async () => structuredClone(data), placeSkill, removeSkill })
  placeSkill.mockResolvedValue({ state: 'current', path: '/placed', skipped: [] })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'Base'))
  await click(button(container, 'beta · On here'))
  expect(placeSkill).not.toHaveBeenCalled()
  expect(container.querySelector('.skills-decision')?.textContent).toContain(
    'Replace the unmanaged beta in Base · Claude?'
  )
})
it('asks before changing edited copies and lets the user keep or replace the edit', async () => {
  placeSkill.mockResolvedValue({ state: 'current', path: '/placed', skipped: [] })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'Base'))
  await click(button(container, 'alpha · On here'))
  expect(container.querySelector('dialog[open]')).not.toBeNull()
  expect(placeSkill).not.toHaveBeenCalled()
  expect(removeSkill).not.toHaveBeenCalled()
  await click(button(container, 'Keep the edit'))
  expect(container.querySelector('dialog[open]')).toBeNull()
  await click(button(container, 'alpha · On here'))
  await click(button(container, 'Replace with library'))
  expect(placeSkill).toHaveBeenCalledWith('alpha', 'base:codex', true)
})
it('explains shared config and links to All spaces and Space settings', async () => {
  const data = structuredClone(snapshot)
  data.presets.push({ id: 'review', name: 'Review', skills: ['alpha'] })
  mockMoly({ readSkills: async () => data })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'Shared'))
  expect(container.textContent).toContain('Shared follows All spaces.')
  expect(container.querySelectorAll('[role="switch"]')).toHaveLength(2)
  expect(container.querySelectorAll('.skills-scope-table td .skill-vendor')).toHaveLength(0)
  expect(container.querySelector('.skills-scope-table thead')?.textContent).toContain('On here')
  expect(button(container, 'alpha · On here').disabled).toBe(false)
  expect(button(container, 'beta · On here').disabled).toBe(false)
  expect(container.querySelector('.preset-pills')).toBeNull()
  expect(container.querySelectorAll('.skills-note')).toHaveLength(1)
  expect(container.querySelector('.skills-note')?.textContent).toContain(
    'Grok skills are managed here and pick up changes from your next message; no restart is needed.'
  )
  await click(button(container, 'Open All spaces'))
  expect(container.querySelectorAll('[role="switch"]')).toHaveLength(2)
  await click(button(container, 'Shared'))
  await click(button(container, 'Space settings…'))
  expect(useMoly.getState()).toMatchObject({ settingsView: 'general', settingsSpaceId: 'shared' })
})
it('explains session timing on the library, every scope and Overview', async () => {
  const { container } = render(createElement(SkillsScreen))
  await flush()
  for (const page of ['Base', 'Shared', 'Own', 'Project', 'Library', 'Overview']) {
    if (page === 'Library') await clickSkillsSidebar(container, page)
    else await click(button(container, page))
    expect(container.textContent).toContain(
      page === 'Shared'
        ? 'Grok skills are managed here and pick up changes from your next message; no restart is needed.'
        : page === 'Own'
          ? 'Claude and Codex pick up changes in new sessions. Grok picks up changes from your next message; no restart is needed.'
          : 'Changes reach sessions started after them. Running sessions keep what they started with.'
    )
    if (page === 'Own') {
      expect(
        Array.from(container.querySelectorAll('p.skills-note span'), (span) => span.textContent)
      ).toEqual([
        'Claude and Codex pick up changes in new sessions. Grok picks up changes from your next message; no restart is needed.'
      ])
    }
    if (page === 'Base') {
      expect(container.querySelector('.skills-note')?.textContent).toBe(
        'Changes reach sessions started after them. Running sessions keep what they started with.'
      )
    }
  }
})
it('offers only placeable scopes in Add skill, Place and Apply preset dialogs', async () => {
  const data = structuredClone(snapshot)
  data.presets.push({ id: 'review', name: 'Review', skills: ['alpha'] })
  mockMoly({
    readSkills: async () => data,
    inspectSkillSource: async () => [
      { name: 'gamma', description: 'New skill', path: 'gamma', exists: false }
    ]
  })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'Add skill'))
  await change(get(get(container, 'dialog'), 'input'), 'https://example.test/skills')
  await click(button(container, 'Find skills'))
  const destinations = (): string[] =>
    [...container.querySelectorAll('dialog select option')].map(
      (option) => option.textContent ?? ''
    )
  expect(destinations()).toEqual(['Base', 'Own', 'Nowhere yet'])
  await click(button(container, 'Cancel'))
  await click(button(container, 'Select'))
  await click(get(container, 'input[aria-label="alpha"]'))
  await click(button(container, 'Turn on in…'))
  expect(destinations()).toEqual(['Base', 'Own'])
  await click(button(container, 'Cancel'))
  await clickSkillsSidebar(container, 'Review')
  await click(button(container, 'Apply to…'))
  expect(destinations()).toEqual(['Base', 'Own'])
})

it.each(['absent', 'current', 'edited', 'outdated'] as const)(
  'shows the Shared row following All spaces with %s Grok skills',
  async (state) => {
    const data = structuredClone(snapshot)
    data.scopes[1].targets[0].states.alpha = state
    mockMoly({ readSkills: async () => data })
    const { container } = render(createElement(SkillsScreen))
    await flush()
    expect(button(container, 'Shared').textContent).toBe('Shared= All spaces2')
  }
)

it('surfaces load and placement errors and permits retry', async () => {
  const readSkills = vi
    .fn()
    .mockRejectedValueOnce(new Error('Read failed'))
    .mockResolvedValue(snapshot)
  mockMoly({ readSkills, placeSkill, removeSkill, listConfigScopes: async () => [] })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  expect(container.textContent).toContain('Read failed')
  await click(button(container, 'Retry'))
  await click(button(container, 'Base'))
  placeSkill.mockRejectedValueOnce(new Error('Placement failed'))
  await click(button(container, 'beta · On here'))
  expect(container.textContent).toContain('Placement failed')
  expect(button(container, 'beta · On here').disabled).toBe(false)
})

it('refreshes switch state and library badges after placement and removal', async () => {
  const data = structuredClone(snapshot)
  mockMoly({
    readSkills: async () => structuredClone(data),
    placeSkill: async () => {
      data.scopes[0].targets[1].states.beta = 'current'
      return { state: 'current', path: '/placed', skipped: ['outside-link'] }
    },
    removeSkill: async () => {
      data.scopes[0].targets[1].states.beta = 'absent'
      return { state: 'absent', path: '/placed', skipped: [] }
    }
  })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'Base'))
  await click(button(container, 'beta · On here'))
  expect(button(container, 'beta · On here').getAttribute('aria-checked')).toBe('true')
  expect(container.textContent).toContain('Up to date')
  expect(container.textContent).toContain('outside-link')
  await clickSkillsSidebar(container, 'Library')
  expect(card(container, 'beta')?.textContent).toContain('Base')
  await click(button(container, 'Base'))
  await click(button(container, 'beta · On here'))
  expect(button(container, 'beta · On here').getAttribute('aria-checked')).toBe('false')
  await clickSkillsSidebar(container, 'Library')
  expect(card(container, 'beta')?.textContent).toContain('Not in use')
})
it('disables writes while a placement is pending and handles a copy edited since the last read', async () => {
  const placing = Promise.withResolvers<{ state: 'edited'; path: string; skipped: string[] }>()
  placeSkill.mockImplementationOnce(() => placing.promise)
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'Base'))
  await click(button(container, 'beta · On here'))
  expect(button(container, 'alpha · On here').disabled).toBe(true)
  await click(button(container, 'beta · On here'))
  expect(placeSkill).toHaveBeenCalledTimes(1)
  await act(async () => placing.resolve({ state: 'edited', path: '/edited', skipped: [] }))
  expect(container.querySelector('dialog[open]')?.textContent).toContain('beta')
  expect(removeSkill).not.toHaveBeenCalled()
})
it('ignores a late library read after the screen unmounts', async () => {
  const read = Promise.withResolvers<SkillsSnapshot>()
  mockMoly({ readSkills: () => read.promise })
  const { unmount } = render(createElement(SkillsScreen))
  unmount()
  await act(async () => read.resolve(snapshot))
})

it('keeps an edited-copy failure visible inside the decision dialog', async () => {
  placeSkill.mockRejectedValueOnce(new Error('Cannot replace this copy'))
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'Base'))
  await click(button(container, 'alpha · On here'))
  await click(button(container, 'Replace with library'))
  expect(container.querySelector('dialog [role="alert"]')?.textContent).toContain(
    'Cannot replace this copy'
  )
  expect(button(container, 'Keep the edit').disabled).toBe(false)
})
it('refreshes the library when a pending placement finishes after navigating away', async () => {
  const data = structuredClone(snapshot)
  const placing = Promise.withResolvers<{ state: 'current'; path: string; skipped: string[] }>()
  mockMoly({ readSkills: async () => structuredClone(data), placeSkill: () => placing.promise })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'Base'))
  await click(button(container, 'beta · On here'))
  await clickSkillsSidebar(container, 'Library')
  data.scopes[0].targets[1].states.beta = 'current'
  await act(async () => placing.resolve({ state: 'current', path: '/placed', skipped: [] }))
  expect(card(container, 'beta')?.textContent).toContain('Base')
})

it('requires confirmation before replacing an unmanaged scope copy', async () => {
  placeSkill.mockResolvedValue({ state: 'current', path: '/placed', skipped: [] })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'Own'))
  await click(button(container, 'beta · On here'))
  expect(placeSkill).not.toHaveBeenCalled()
  expect(removeSkill).not.toHaveBeenCalled()
  await click(button(container, 'Replace with library'))
  expect(placeSkill).toHaveBeenLastCalledWith('beta', 'space:own:claude', true)
})

it('adds selected git skills to a scope and vendors, with existing library names disabled', async () => {
  const inspectSkillSource = vi.fn().mockResolvedValue([
    { name: 'alpha', description: 'Existing', path: 'alpha', exists: true },
    { name: 'gamma', description: 'New review', path: 'gamma', exists: false },
    { name: 'delta', description: 'New testing', path: 'delta', exists: false }
  ])
  const addSkills = vi.fn().mockResolvedValue({ skipped: ['gamma/escape'] })
  mockMoly({ readSkills: async () => structuredClone(snapshot), inspectSkillSource, addSkills })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'Add skill'))
  expect(container.querySelector('dialog[open]')).not.toBeNull()
  const dialog = get(container, 'dialog')
  await change(get(dialog, 'input'), 'https://host/org/repo/tree/main/skills')
  await click(button(dialog, 'Find skills'))
  expect(inspectSkillSource).toHaveBeenCalledWith({
    kind: 'git',
    location: 'https://host/org/repo/tree/main/skills'
  })
  const boxes = [...dialog.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
  expect(boxes[0].disabled).toBe(true)
  expect(boxes[0].checked).toBe(false)
  await click(boxes[2])
  await click(button(dialog, 'Add 1 skill'))
  expect(addSkills).toHaveBeenCalledWith(
    { kind: 'git', location: 'https://host/org/repo/tree/main/skills' },
    ['gamma'],
    ['base:claude', 'base:codex']
  )
  expect(container.querySelector('dialog[open]')).toBeNull()
  expect(container.textContent).toContain('gamma/escape')
})
it('keeps import failures in the dialog and blocks closing and duplicate writes while adding', async () => {
  const adding = Promise.withResolvers<{ skipped: string[] }>()
  const addSkills = vi.fn(() => adding.promise)
  mockMoly({
    readSkills: async () => structuredClone(snapshot),
    inspectSkillSource: async () => [{ name: 'new', description: 'New', path: '.', exists: false }],
    addSkills
  })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'Add skill'))
  await change(get(get(container, 'dialog'), 'input'), 'https://host/repo')
  await click(button(container, 'Find skills'))
  await click(button(container, 'Add 1 skill'))
  expect(button(container, 'Cancel').disabled).toBe(true)
  await act(async () =>
    adding.reject(new Error('Could not add skills from https://host/repo: denied'))
  )
  expect(get(container, 'dialog').textContent).toContain('https://host/repo: denied')
  expect(button(container, 'Add 1 skill').disabled).toBe(false)
})

it('uses the selected scope, excludes shared scopes, and permits adding without placements', async () => {
  const addSkills = vi.fn().mockResolvedValue({ skipped: [] })
  mockMoly({
    readSkills: async () => structuredClone(snapshot),
    inspectSkillSource: async () => [{ name: 'new', description: 'New', path: '.', exists: false }],
    addSkills
  })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  for (const where of ['{"kind":"space","spaceId":"own"}', '']) {
    await click(button(container, 'Add skill'))
    const dialog = get(container, 'dialog')
    await change(get(dialog, 'input'), 'https://host/repo')
    await click(button(dialog, 'Find skills'))
    expect([...dialog.querySelectorAll('option')].map((option) => option.textContent)).toEqual([
      'Base',
      'Own',
      'Nowhere yet'
    ])
    const select = get(dialog, 'select')
    act(() => {
      select.value = where
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await click(button(dialog, 'Add 1 skill'))
    expect(addSkills).toHaveBeenLastCalledWith(
      { kind: 'git', location: 'https://host/repo' },
      ['new'],
      where ? ['space:own:claude', 'space:own:codex', 'space:own:grok'] : []
    )
  }
})

it('keeps a broken library error on its card while healthy skills and scopes work', async () => {
  const data = structuredClone(snapshot)
  Object.assign(data.skills[1], { error: 'The front matter of /skills/beta/SKILL.md is missing' })
  mockMoly({ readSkills: async () => data })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  expect(container.querySelectorAll('article')).toHaveLength(2)
  const beta = card(container, 'beta')
  expect(beta?.querySelector('[role="alert"]')?.textContent).toBe(
    'The front matter of /skills/beta/SKILL.md is missing'
  )
  expect(beta?.querySelector('.skill-card-open')).toBeNull()
  expect(beta?.querySelector('button')?.getAttribute('aria-label')).toBe('Remove beta')
  await click(button(container, 'Base'))
  expect(button(container, 'alpha · On here').disabled).toBe(false)
  expect(container.querySelector('[role="switch"][aria-label="beta · On here"]')).toBeNull()
})
it('counts orphaned copies and allows only removal, for the agent where they exist', async () => {
  const data = structuredClone(snapshot)
  data.skills = data.skills.filter((skill) => skill.name !== 'alpha')
  delete data.scopes[0].targets[1].states.alpha
  mockMoly({
    readSkills: async () => structuredClone(data),
    removeSkill: async (name: string, id: string, discardEdit?: boolean) => {
      delete data.scopes[0].targets[0].states[name]
      return removeSkill(name, id, discardEdit)
    }
  })
  removeSkill.mockResolvedValue({ state: 'absent', path: '/removed', skipped: [] })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  expect(button(container, 'Base').textContent).toBe('Base2')
  await click(button(container, 'Base'))
  expect(container.textContent).toContain('Not in the library')
  expect(button(container, 'alpha · On here').getAttribute('aria-checked')).toBe('true')
  expect(container.textContent).toContain('Claude only')
  expect(button(container, 'alpha · On here').disabled).toBe(false)
  await click(button(container, 'alpha · On here'))
  expect(removeSkill).toHaveBeenCalledExactlyOnceWith('alpha', 'base:claude', false)
  expect(placeSkill).not.toHaveBeenCalled()
  expect(container.querySelector('[aria-label="alpha · On here"]')).toBeNull()
  expect(button(container, 'Base').textContent).toBe('Base1')
})
it('shows toggle errors without the Electron IPC wrapper', async () => {
  placeSkill.mockRejectedValue(
    new Error("Error invoking remote method 'skills:place': Error: Could not place alpha")
  )
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'Base'))
  await click(button(container, 'beta · On here'))
  expect(container.querySelector('[role="alert"]')?.textContent).toBe('Could not place alpha')
})
it('keeps the switch disabled until the refreshed snapshot arrives, then removes the new copy', async () => {
  const refreshed = Promise.withResolvers<SkillsSnapshot>()
  const updated = structuredClone(snapshot)
  updated.scopes[0].targets[0].states.beta = 'current'
  updated.scopes[0].targets[1].states.beta = 'current'
  const readSkills = vi
    .fn()
    .mockResolvedValueOnce(structuredClone(snapshot))
    .mockImplementationOnce(() => refreshed.promise)
    .mockResolvedValue(updated)
  mockMoly({ readSkills, placeSkill, removeSkill })
  placeSkill.mockResolvedValue({ state: 'current', path: '/placed', skipped: [] })
  removeSkill.mockResolvedValue({ state: 'absent', path: '/placed', skipped: [] })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'Base'))
  await click(button(container, 'beta · On here'))
  expect(button(container, 'beta · On here').disabled).toBe(true)
  await click(button(container, 'beta · On here'))
  expect(placeSkill.mock.calls).toEqual([['beta', 'base:claude', false]])
  await act(async () => refreshed.resolve(updated))
  expect(placeSkill.mock.calls).toEqual([
    ['beta', 'base:claude', false],
    ['beta', 'base:codex', false]
  ])
  expect(button(container, 'beta · On here').disabled).toBe(false)
  await click(button(container, 'beta · On here'))
  expect(removeSkill.mock.calls).toEqual([
    ['beta', 'base:claude', false],
    ['beta', 'base:codex', false]
  ])
})

it.each(['already edited', 'edited during removal'])(
  'offers to trash an orphaned copy that is %s',
  async (when) => {
    const data = structuredClone(snapshot)
    data.skills = data.skills.filter((skill) => skill.name !== 'alpha')
    delete data.scopes[0].targets[1].states.alpha
    data.scopes[0].targets[0].states.alpha = when === 'already edited' ? 'edited' : 'current'
    mockMoly({ readSkills: async () => structuredClone(data), placeSkill, removeSkill })
    removeSkill.mockResolvedValue({ state: 'edited', path: '/edited', skipped: [] })
    const { container } = render(createElement(SkillsScreen))
    await flush()
    await click(button(container, 'Base'))
    await click(button(container, 'alpha · On here'))
    expect(container.querySelector('dialog[open]')).not.toBeNull()
    expect(container.querySelector('#edited-skill-body .num')?.textContent).toBe('.molylab-trash')
    expect(container.querySelector('#edited-skill-body')?.textContent).toBe(
      'This edited copy is no longer available in the library. Move it to .molylab-trash to turn it off, or keep the edit.'
    )
    expect(container.querySelector('dialog')?.textContent).not.toContain('Save as library version')
    expect(container.querySelector('dialog')?.textContent).not.toContain('Replace with library')
    removeSkill.mockResolvedValueOnce({ state: 'absent', path: '/edited', skipped: [] })
    await click(button(container, 'Move to trash'))
    expect(removeSkill).toHaveBeenLastCalledWith('alpha', 'base:claude', true)
    expect(container.querySelector('dialog[open]')).toBeNull()
    expect(placeSkill).not.toHaveBeenCalled()
  }
)

it('shows a broken library skill with its error and permits removing its placed copy', async () => {
  const data = structuredClone(snapshot)
  data.skills[0].error = 'The front matter of /skills/alpha/SKILL.md is missing'
  delete data.scopes[0].targets[1].states.alpha
  mockMoly({
    readSkills: async () => structuredClone(data),
    placeSkill,
    removeSkill: async (name: string, id: string, discardEdit?: boolean) => {
      data.scopes[0].targets[0].states[name] = 'absent'
      return removeSkill(name, id, discardEdit)
    }
  })
  removeSkill.mockResolvedValue({ state: 'absent', path: '/removed', skipped: [] })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'Base'))
  expect(container.textContent).not.toContain('Not in the library')
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(data.skills[0].error)
  expect(button(container, 'alpha · On here').getAttribute('aria-checked')).toBe('true')
  expect(button(container, 'alpha · On here').disabled).toBe(false)
  await click(button(container, 'alpha · On here'))
  expect(removeSkill).toHaveBeenCalledWith('alpha', 'base:claude', false)
  expect(container.querySelector('[aria-label="alpha · On here"]')).toBeNull()
  expect(placeSkill).not.toHaveBeenCalled()
})
it('opens Updates from the rail or a library update badge and checks on demand', async () => {
  const updates = {
    mode: 'notify',
    autoUpdated: [],
    lastCheck: '2026-11-14T12:00:00Z',
    checking: false,
    errors: [],
    results: {},
    updates: [
      {
        name: 'beta',
        kind: 'git',
        oldVersion: 'abc',
        newVersion: 'def',
        before: 'Old',
        after: 'New'
      }
    ]
  }
  const check = vi.fn(async () => updates)
  mockMoly({
    readSkills: async () => snapshot,
    readSkillUpdates: async () => updates,
    checkSkillUpdates: check
  })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'Update'))
  expect(openInSkillsSidebar(container)).toEqual(['Updates'])
  expect(container.textContent).toContain('abc → def')
  await click(button(container, 'Check now'))
  expect(check).toHaveBeenCalledOnce()
  await clickSkillsSidebar(container, 'Library')
  await clickSkillsSidebar(container, 'Updates')
  expect(container.textContent).toContain('After each check')
})

it('filters library updates, counts them in badges and checks from the library header', async () => {
  const updates: import('../../src/shared/types').SkillUpdatesSnapshot = {
    mode: 'notify',
    autoUpdated: [],
    lastCheck: null,
    checking: false,
    errors: [],
    results: {},
    updates: [
      {
        name: 'beta',
        kind: 'git',
        oldVersion: 'abc',
        newVersion: 'def',
        before: 'Old',
        after: 'New'
      }
    ]
  }
  const checking = Promise.withResolvers<typeof updates>()
  const check = vi.fn(() => checking.promise)
  mockMoly({
    readSkills: async () => snapshot,
    readSkillUpdates: async () => updates,
    checkSkillUpdates: check
  })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  expect(button(skillsSidebar(container), 'Updates').textContent).toBe('Updates1')
  const filter = container.querySelector<HTMLButtonElement>(
    '.skills-toolbar .seg button:last-child'
  )
  if (!filter) throw new Error('Missing updates filter')
  expect(filter.textContent).toBe('Updates1')
  await click(filter)
  expect(container.querySelectorAll('article')).toHaveLength(1)
  expect(container.querySelector('article h3')?.textContent).toContain('beta')
  expect(container.querySelector('article h3 .skill-update-pill')?.textContent).toBe('Update')
  await click(button(container, 'Check for updates'))
  expect(check).toHaveBeenCalledOnce()
  expect(button(container, 'Check for updates').disabled).toBe(true)
  await act(async () => checking.resolve(updates))
  expect(button(container, 'Check for updates').disabled).toBe(false)
})

it('reads updates once and refreshes placements from pushed events, then unsubscribes', async () => {
  const updates: import('../../src/shared/types').SkillUpdatesSnapshot = {
    mode: 'notify',
    autoUpdated: [],
    lastCheck: null,
    checking: false,
    errors: [],
    results: {},
    updates: []
  }
  const readSkills = vi.fn(async () => snapshot)
  const readSkillUpdates = vi.fn(async () => updates)
  const unsubscribe = vi.fn()
  let publish: (event: import('../../src/shared/types').MolyEvent) => void = () => {}
  mockMoly({
    readSkills,
    readSkillUpdates,
    onEvent: (listener: typeof publish) => {
      publish = listener
      return unsubscribe
    }
  })
  const interval = vi.spyOn(window, 'setInterval')
  const { container, unmount } = render(createElement(SkillsScreen))
  await flush()
  await act(async () =>
    publish({
      type: 'skill-updates',
      snapshot: {
        ...updates,
        updates: [
          { name: 'beta', kind: 'git', oldVersion: 'a', newVersion: 'b', before: '', after: '' }
        ]
      }
    })
  )
  expect(readSkillUpdates).toHaveBeenCalledOnce()
  expect(readSkills).toHaveBeenCalledTimes(2)
  expect(button(container, 'Update').className).toContain('skill-update-pill')
  expect(interval).not.toHaveBeenCalled()
  unmount()
  expect(unsubscribe).toHaveBeenCalledOnce()
  interval.mockRestore()
})

it('adopts a grouped foreign skill with one click and lists different copies', async () => {
  const data = structuredClone(snapshot)
  Object.assign(data.scopes[0].targets[0].foreign[0], { key: 'outside', hash: 'same' })
  data.scopes[0].targets[1].foreign.push({
    name: 'outside',
    description: 'External',
    path: '/base/codex/skills/outside',
    key: 'outside',
    hash: 'same'
  })
  data.scopes[2].targets[0].foreign.push({
    name: 'outside',
    description: 'External',
    path: '/own/skills/outside-match',
    key: 'outside-match',
    hash: 'same'
  })
  const adoptSkill = vi.fn().mockResolvedValue({
    kind: 'adopted',
    name: 'outside',
    placements: [
      '/base/claude/skills/outside',
      '/base/codex/skills/outside',
      '/own/skills/outside-match'
    ],
    different: ['/own/skills/outside'],
    skipped: [],
    failed: []
  })
  mockMoly({ readSkills: async () => structuredClone(data), adoptSkill })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'Base'))
  expect(container.textContent).toContain('same skill in 2 more places')
  expect(
    button(get(get(container, 'section[class="skills-foreign"]'), 'tr'), 'Add to library').title
  ).toBe('Same skill found in 3 places')
  await click(
    button(get(get(container, 'section[class="skills-foreign"]'), 'tr'), 'Add to library')
  )
  expect(adoptSkill).toHaveBeenCalledWith('base:claude', 'outside')
  expect(get(container, 'p[role="status"]').textContent).toBe(
    'outside is now in the library; 3 copies are managed. Same name with different content, left untouched: /own/skills/outside'
  )
})
it('adds every plain not-managed skill after a confirmation that groups what is skipped', async () => {
  const data = structuredClone(snapshot)
  const claude = data.scopes[0].targets[0]
  claude.foreign.push(
    {
      name: 'second',
      description: 'Two',
      path: '/base/claude/skills/second',
      key: 'second',
      hash: 's'
    },
    { name: 'ext', description: 'Linked', path: '/base/claude/skills/ext', link: '/elsewhere/ext' },
    { name: 'beta', description: 'Known', path: '/base/claude/skills/beta', key: 'beta', hash: 'b' }
  )
  const adoptSkill = vi.fn(async (_id: string, key: string) => ({
    kind: 'adopted' as const,
    name: key,
    placements: [`/base/claude/skills/${key}`],
    different: [],
    skipped: [],
    failed: []
  }))
  mockMoly({ readSkills: async () => structuredClone(data), adoptSkill })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'Own'))
  expect(container.textContent).not.toContain('Add all to library')
  await click(button(container, 'Base'))
  await click(button(container, 'Add all to library'))
  const dialog = get(container, 'dialog')
  expect(dialog.textContent).toContain('Add 2 skills to the library?')
  expect(dialog.textContent).toContain('1 link to a folder elsewhere')
  expect(dialog.textContent).toContain('1 already in the library')
  expect(adoptSkill).not.toHaveBeenCalled()
  await click(button(dialog, 'Add 2'))
  await flush()
  expect(adoptSkill.mock.calls).toEqual([
    ['base:claude', 'outside'],
    ['base:claude', 'second']
  ])
  expect(get(container, 'dialog').textContent).toContain('Added 2 skills')
})

it('offers Add all to library only when at least two skills can be added', async () => {
  mockMoly({ readSkills: async () => structuredClone(snapshot) })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'Base'))
  expect(container.textContent).toContain('New skills')
  expect(container.textContent).not.toContain('Add all to library')
})

it('opens the existing replacement decision when adopting a library name', async () => {
  const adoptSkill = vi.fn().mockResolvedValue({ kind: 'exists', name: 'beta' })
  const replaceForeignSkill = vi
    .fn()
    .mockResolvedValue({ state: 'current', path: '/own/skills/beta', skipped: [] })
  mockMoly({
    readSkills: async () => structuredClone(snapshot),
    adoptSkill,
    replaceForeignSkill,
    placeSkill,
    removeSkill
  })
  placeSkill.mockResolvedValue({ state: 'current', path: '/own/skills/beta', skipped: [] })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'Own'))
  await click(button(container, 'Add to library'))
  expect(get(container, 'dialog').textContent).toContain(
    'Replace the unmanaged beta in Own · Claude?'
  )
  expect(placeSkill).not.toHaveBeenCalled()
  await click(button(container, 'Replace with library'))
  expect(replaceForeignSkill).toHaveBeenCalledWith('space:own:claude', 'beta')
  expect(placeSkill).not.toHaveBeenCalled()
})
it('shows adoption errors and allows retry', async () => {
  const adoptSkill = vi.fn().mockRejectedValue(new Error('Cannot adopt this folder'))
  mockMoly({
    readSkills: async () => structuredClone(snapshot),
    adoptSkill,
    placeSkill,
    removeSkill
  })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'Base'))
  await click(button(container, 'Add to library'))
  expect(container.textContent).toContain('Cannot adopt this folder')
  expect(button(container, 'Add to library').disabled).toBe(false)
})

it('blocks repeated adoption while pending and refreshes the library and scope after success', async () => {
  const data = structuredClone(snapshot)
  const adopting = Promise.withResolvers<Awaited<ReturnType<Window['moly']['adoptSkill']>>>()
  const adoptSkill = vi.fn(() => adopting.promise)
  mockMoly({ readSkills: async () => structuredClone(data), adoptSkill })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'Base'))
  await click(button(container, 'Add to library'))
  expect(button(container, 'Add to library').disabled).toBe(true)
  expect(button(container, 'alpha · On here').disabled).toBe(true)
  data.scopes[0].targets[0].foreign = []
  data.scopes[0].targets[0].states.outside = 'current'
  data.skills.push({
    name: 'outside',
    description: 'External',
    tags: [],
    source: { kind: 'folder', path: '/base/claude/skills/outside' },
    addedAt: '2026-11-14T00:00:00.000Z'
  })
  await act(async () =>
    adopting.resolve({
      kind: 'adopted',
      name: 'outside',
      placements: ['/base/claude/skills/outside'],
      different: [],
      skipped: [],
      failed: []
    })
  )
  expect(container.querySelector('.skills-foreign')).toBeNull()
  expect(button(container, 'outside · On here').getAttribute('aria-checked')).toBe('true')
  await clickSkillsSidebar(container, 'Library')
  expect(container.querySelectorAll('article')).toHaveLength(3)
  expect(adoptSkill).toHaveBeenCalledTimes(1)
})

it('uses the discovered key when replacing an adopted nested name collision', async () => {
  const data = structuredClone(snapshot)
  data.scopes[2].targets[0].foreign[0].key = 'group/beta'
  const replaceForeignSkill = vi
    .fn()
    .mockResolvedValue({ state: 'current', path: '/own/skills/group/beta', skipped: [] })
  mockMoly({
    readSkills: async () => structuredClone(data),
    adoptSkill: async () => ({ kind: 'exists', name: 'beta' }),
    replaceForeignSkill
  })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'Own'))
  await click(button(container, 'Add to library'))
  await click(button(container, 'Replace with library'))
  expect(replaceForeignSkill).toHaveBeenCalledWith('space:own:claude', 'group/beta')
})

it.each([
  [0, 'outside is now in the library'],
  [1, 'outside is now in the library and managed here'],
  [2, 'outside is now in the library; 2 copies are managed']
])('reports adoption with %i managed copies', async (count, notice) => {
  mockMoly({
    readSkills: async () => structuredClone(snapshot),
    adoptSkill: async () => ({
      kind: 'adopted',
      name: 'outside',
      placements: Array.from({ length: count }, (_, i) => `/target/${i}/outside`),
      different: [],
      skipped: [],
      failed: []
    })
  })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'Base'))
  await click(button(container, 'Add to library'))
  expect(get(container, 'p[role="status"]').textContent).toBe(notice)
})

it('explains why a broken foreign skill cannot be added and announces its error', async () => {
  const data = structuredClone(snapshot)
  const skill = data.scopes[0].targets[0].foreign[0]
  delete skill.key
  skill.description = 'Invalid front matter'
  data.scopes[0].targets[1].foreign = [{ ...skill, path: '/base/codex/skills/outside' }]
  mockMoly({ readSkills: async () => structuredClone(data) })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'Base'))
  const row = get(get(container, 'section[class="skills-foreign"]'), 'tr')
  expect(button(row, 'Add to library').disabled).toBe(true)
  expect(button(row, 'Add to library').title).toBe(
    'This skill cannot be added: its SKILL.md has no valid front matter.'
  )
  expect(get(row, 'p[role="alert"]').className).toBe('skill-error')
  expect(get(row, 'p[role="alert"]').textContent).toContain('Invalid front matter')
})

it.each(['edited', 'foreign'] as const)(
  'keeps the nested replacement key after a retryable %s result',
  async (state) => {
    const data = structuredClone(snapshot)
    data.scopes[2].targets[0].foreign[0].key = 'group/beta'
    const replaceForeignSkill = vi
      .fn()
      .mockResolvedValueOnce({ state, path: '/own/skills/group/beta', skipped: [] })
      .mockResolvedValueOnce({ state: 'current', path: '/own/skills/group/beta', skipped: [] })
    mockMoly({
      readSkillEdits: async () => [
        { path: 'SKILL.md', before: 'old', after: 'edited', beforeMode: false, afterMode: false }
      ],
      readSkills: async () => structuredClone(data),
      adoptSkill: async () => ({ kind: 'exists', name: 'beta' }),
      replaceForeignSkill
    })
    const { container } = render(createElement(SkillsScreen))
    await flush()
    await click(button(container, 'Own'))
    await click(button(container, 'Add to library'))
    await click(button(container, 'Replace with library'))
    await flush()
    await click(button(container, 'Replace with library'))
    expect(replaceForeignSkill.mock.calls).toEqual([
      ['space:own:claude', 'group/beta'],
      ['space:own:claude', 'group/beta']
    ])
  }
)

it('refreshes instead of opening an edited decision when the copy now equals the library', async () => {
  const readSkills = vi.fn().mockResolvedValue(structuredClone(snapshot))
  mockMoly({ readSkills, readSkillEdits: async () => [] })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'Base'))
  await click(button(container, 'alpha · On here'))
  expect(container.querySelector('dialog[open]')).toBeNull()
  expect(readSkills).toHaveBeenCalledTimes(2)
  expect(placeSkill).not.toHaveBeenCalled()
  expect(removeSkill).not.toHaveBeenCalled()
})

it.each(['Shared', 'Own'])(
  'offers Grok on the %s space page and explains its timing once',
  async (page) => {
    const data = structuredClone(snapshot)
    for (const scope of data.scopes) {
      for (const target of scope.targets) {
        if (target.vendor === 'grok') target.states = { alpha: 'absent', beta: 'current' }
      }
    }
    placeSkill.mockResolvedValue({ state: 'current', path: '/placed', skipped: [] })
    removeSkill.mockResolvedValue({ state: 'absent', path: '/placed', skipped: [] })
    mockMoly({ readSkills: async () => structuredClone(data), placeSkill, removeSkill })
    const { container } = render(createElement(SkillsScreen))
    await flush()
    await click(button(container, page))
    expect(container.querySelectorAll('[role="switch"]')).toHaveLength(page === 'Shared' ? 2 : 4)
    const grok = (name: string): string =>
      page === 'Shared' ? `${name} · On here` : `${name} · Grok`
    expect(
      container.textContent?.split(
        page === 'Shared'
          ? 'Grok skills are managed here and pick up changes from your next message; no restart is needed.'
          : 'Grok picks up changes from your next message; no restart is needed.'
      )
    ).toHaveLength(2)
    await click(button(container, grok('alpha')))
    expect(placeSkill).toHaveBeenCalledWith('alpha', `space:${page.toLowerCase()}:grok`, false)
    await click(button(container, grok('beta')))
    expect(removeSkill).toHaveBeenCalledWith('beta', `space:${page.toLowerCase()}:grok`, false)
    if (page === 'Shared') {
      expect(container.textContent).toContain('Shared follows All spaces.')
    }
    for (const other of ['Base', 'Project']) {
      await click(button(container, other))
      expect(container.querySelector('[aria-label="alpha · Grok"]')).toBeNull()
      expect(container.textContent).not.toContain('Grok picks up changes')
    }
  }
)

it.each(['foreign', 'edited'] as const)(
  'requires an explicit replace for a %s Grok copy',
  async (state) => {
    const data = structuredClone(snapshot)
    data.scopes[1].targets[0].states.alpha = state
    placeSkill.mockResolvedValue({ state: 'current', path: '/placed', skipped: [] })
    mockMoly({
      readSkills: async () => data,
      placeSkill,
      readSkillEdits: async () => [
        { path: 'SKILL.md', before: 'old', after: 'edited', beforeMode: false, afterMode: false }
      ]
    })
    const { container } = render(createElement(SkillsScreen))
    await flush()
    await click(button(container, 'Shared'))
    await click(button(container, 'alpha · On here'))
    expect(placeSkill).not.toHaveBeenCalled()
    expect(removeSkill).not.toHaveBeenCalled()
    await click(button(container, 'Replace with library'))
    expect(placeSkill).toHaveBeenCalledWith('alpha', 'space:shared:grok', true)
  }
)

it('coalesces refresh bursts into one in-flight read and one pending read', async () => {
  const { reads, readSkills } = deferredReads()
  let publish: (event: import('../../src/shared/types').MolyEvent) => void = () => {}
  mockMoly({
    readSkills,
    onEvent: (listener: typeof publish) => {
      publish = listener
      return () => {}
    }
  })
  const { container, unmount } = render(createElement(SkillsScreen))
  const event: import('../../src/shared/types').MolyEvent = {
    type: 'skill-updates',
    snapshot: {
      mode: 'notify',
      checking: false,
      lastCheck: null,
      updates: [],
      errors: [],
      results: {},
      autoUpdated: []
    }
  }
  await act(async () => {
    for (let i = 0; i < 20; i++) publish(event)
  })
  expect(readSkills).toHaveBeenCalledOnce()
  await act(async () => reads[0].resolve(snapshot))
  expect(readSkills).toHaveBeenCalledTimes(2)
  const fresh = structuredClone(snapshot)
  fresh.skills[0].description = 'Fresh description'
  await act(async () => reads[1].resolve(fresh))
  expect(readSkills).toHaveBeenCalledTimes(2)
  expect(container.textContent).toContain('Fresh description')
  await act(async () => {
    publish(event)
    publish(event)
  })
  expect(readSkills).toHaveBeenCalledTimes(3)
  unmount()
  await act(async () => reads[2].resolve(snapshot))
  expect(readSkills).toHaveBeenCalledTimes(3)
})

it('drains a queued refresh after a failed read and allows retry after the queue fails', async () => {
  const { reads, readSkills } = deferredReads()
  let publish: (event: import('../../src/shared/types').MolyEvent) => void = () => {}
  mockMoly({
    readSkills,
    onEvent: (listener: typeof publish) => {
      publish = listener
      return () => {}
    }
  })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await act(async () =>
    publish({ type: 'skill-updates', snapshot: await window.moly.readSkillUpdates() })
  )
  expect(readSkills).toHaveBeenCalledOnce()
  await act(async () => reads[0].reject(new Error('stale failure')))
  expect(readSkills).toHaveBeenCalledTimes(2)
  expect(container.textContent).not.toContain('stale failure')
  await act(async () => reads[1].reject(new Error('latest failure')))
  expect(container.textContent).toContain('latest failure')
  await click(button(container, 'Retry'))
  expect(readSkills).toHaveBeenCalledTimes(3)
  await act(async () => reads[2].resolve(snapshot))
  expect(container.textContent).not.toContain('latest failure')
  expect(container.textContent).toContain('Review changes')
})

it('shows linked, suite, synced and old-folder skills once, read-only, and turns a link off directly', async () => {
  removeSkill.mockResolvedValue({ state: 'absent', path: '/base/claude/skills/alpha', skipped: [] })
  const data = structuredClone(snapshot)
  const [claude, codex] = data.scopes[0].targets
  claude.states.alpha = 'edited'
  codex.states.alpha = 'current'
  claude.links = { alpha: 'codex' }
  claude.foreign.push({
    name: 'ext',
    description: 'Lives in a repository',
    path: '/base/claude/skills/ext',
    link: '/repo/.claude/skills/ext'
  })
  claude.suites = [{ name: 'devkit', path: '/base/claude/skills/devkit', count: 53 }]
  claude.synced = [
    {
      name: 'docs',
      description: 'Shared docs',
      path: '/base/claude/skills/synced/a/docs',
      key: 'a/docs',
      copies: 3
    }
  ]
  codex.legacy = [
    { name: 'old', description: 'Old place', path: '/home/.codex/skills/old', key: 'old' },
    { name: 'broken', description: 'SKILL.md has no name', path: '/home/.codex/skills/broken' }
  ]
  mockMoly({ readSkills: async () => structuredClone(data), removeSkill })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  expect(button(container, 'Base').textContent).toBe('Base4')
  await click(button(container, 'Base'))
  expect(container.querySelectorAll('.skills-scope-table tbody tr')).toHaveLength(2)
  expect(container.querySelector('.skills-scope-table')?.textContent).toContain(
    'Claude linked to the Codex copy'
  )
  const [notManaged, synced] = container.querySelectorAll('section.skills-foreign')
  const rows = [...notManaged.querySelectorAll('tr')]
  const row = (name: string): HTMLTableRowElement => {
    const found = rows.find((tr) => tr.querySelector('b')?.textContent === name)
    if (!found) throw new Error(`Missing row ${name}`)
    return found
  }
  expect(rows.map((tr) => tr.querySelector('b')?.textContent)).toEqual([
    'outside',
    'ext',
    'devkit',
    'old',
    'broken'
  ])
  expect(row('ext').textContent).toContain('Lives in a repository')
  expect(row('ext').textContent).toContain('Link to /repo/.claude/skills/ext')
  expect(row('ext').querySelector('button')).toBeNull()
  expect(row('ext').querySelector('[role="alert"]')).toBeNull()
  expect(row('devkit').textContent).toContain('53 skills · updates itself')
  expect(row('devkit').textContent).toContain('/base/claude/skills/devkit')
  expect(row('devkit').querySelector('button')).toBeNull()
  expect(row('old').textContent).toContain('/home/.codex/skills/old')
  expect(row('old').textContent).toContain('Codex')
  expect(row('old').querySelector('button')).toBeNull()
  expect(row('old').querySelector('[role="alert"]')).toBeNull()
  expect(row('broken').querySelector('[role="alert"]')?.textContent).toBe('SKILL.md has no name')
  expect(synced.textContent).toContain('Synced by Claude')
  expect(synced.querySelectorAll('tr')).toHaveLength(1)
  expect(synced.textContent).toContain('Shared docs')
  expect(synced.textContent).toContain('3 copies')
  expect(synced.querySelector('button')).toBeNull()
  await click(button(container, 'alpha · On here'))
  expect(container.querySelector('dialog[open]')).toBeNull()
  expect(removeSkill.mock.calls).toEqual([
    ['alpha', 'base:claude', false],
    ['alpha', 'base:codex', false]
  ])
})
