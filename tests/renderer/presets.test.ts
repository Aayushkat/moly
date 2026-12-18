// @vitest-environment jsdom
import { createElement } from 'react'
import { readFileSync } from 'node:fs'
import { beforeEach, expect, it, vi } from 'vitest'
import { SkillsScreen } from '../../src/renderer/src/components/skills/SkillsScreen'
import { SpaceIsolationSection } from '../../src/renderer/src/components/SpaceIsolationSection'
import { defaultState } from '../../src/main/store'
import { createSpace } from '../../src/main/spaces'
import { useMoly } from '../../src/renderer/src/store'
import type { SkillsSnapshot } from '../../src/shared/types'
import {
  button,
  change,
  click,
  flush,
  get,
  mockMoly,
  clickSkillsSidebar,
  skillsSidebar,
  render,
  stubResizeObserver
} from '../fixtures/dom'
import { target } from '../fixtures/skills'
const snapshot: SkillsSnapshot = {
  packs: [],
  packErrors: [],
  presets: [{ id: 'review', name: 'Review', skills: ['alpha', 'beta'] }],
  skillFlows: [],
  skills: ['alpha', 'beta'].map((name) => ({
    name,
    description: `${name} description`,
    tags: [],
    source: { kind: 'folder', path: '/source' },
    addedAt: '2026-11-14T00:00:00.000Z'
  })),
  scopes: [
    {
      scope: { kind: 'base' },
      label: 'Base',
      targets: [
        target('base:claude', 'claude', '/claude/skills', { alpha: 'current', beta: 'foreign' }),
        target('base:codex', 'codex', '/codex/skills', { alpha: 'absent', beta: 'absent' })
      ]
    }
  ]
}
const apply = vi.fn(async () => ({ changed: 1, skipped: 1, kept: 0, failed: [] }))
const save = vi.fn(async () => {})
beforeEach(() => {
  stubResizeObserver()
  vi.clearAllMocks()
  useMoly.setState({ ...useMoly.getInitialState(), skillsPage: 'library' }, true)
  mockMoly({
    readSkills: async () => structuredClone(snapshot),
    saveSkillPreset: save,
    applySkillPreset: apply
  })
})
it('adds only library skills outside the preset with one click', async () => {
  const data = structuredClone(snapshot)
  data.skills.push({
    name: 'gamma',
    description: 'gamma description',
    tags: [],
    source: { kind: 'folder', path: '/source' },
    addedAt: '2026-11-14T00:00:00.000Z'
  })
  mockMoly({ readSkills: async () => data, saveSkillPreset: save })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await clickSkillsSidebar(container, 'Review')
  expect(container.textContent).toContain('later edits to the preset')
  expect(container.textContent).toContain('alpha description')
  await click(button(container, 'Add skills'))
  const dialog = get(document, 'dialog')
  expect(dialog.textContent).not.toContain('alpha')
  expect(dialog.querySelector('input')).toBeNull()
  await click(button(dialog, 'gammagamma description'))
  expect(save).toHaveBeenCalledWith({
    id: 'review',
    name: 'Review',
    skills: ['alpha', 'beta', 'gamma']
  })
  expect(dialog.textContent).not.toContain('gamma')
})
it('creates a named preset from a selection and exposes reorder controls', async () => {
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await clickSkillsSidebar(container, 'New preset')
  await change(get(document, 'input[aria-label="Name"]'), 'Build')
  await click(get(document, 'input[aria-label="alpha"]'))
  await click(button(document, 'Create'))
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ name: 'Build', skills: ['alpha'] }))
  await clickSkillsSidebar(container, 'Review')
  expect(button(container, 'Move up').disabled).toBe(true)
})
it('shows partial and full pills and applies to every agent with skipped counts', async () => {
  const { container, rerender } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'Base'))
  const pill = button(container, 'Review 1/2')
  await click(pill)
  expect(document.querySelector('dialog')?.textContent).toContain('Skipped: not managed')
  expect(get(document, 'dialog').querySelector('.preset-chip')).toBeNull()
  await click(button(get(document, 'dialog'), 'Apply'))
  expect(apply).toHaveBeenCalledWith('review', ['base:claude', 'base:codex'], true)
  expect(container.textContent).toContain('1 skipped (not managed)')
  await clickSkillsSidebar(container, 'Review')
  expect(container.textContent).not.toContain('1 skipped (not managed)')
  snapshot.scopes[0].targets[0].states.beta = 'current'
  rerender(createElement(SkillsScreen, { key: 'full' }))
  await flush()
  await click(button(container, 'Base'))
  expect(button(container, 'Review 2/2')).toBeTruthy()
  snapshot.scopes[0].targets[0].states.beta = 'foreign'
})
it('offers start with preset for first own config and applies to both vendors after switching', async () => {
  const state = defaultState()
  const space = createSpace(state, 'Space')
  state.spaces = [space]
  const setConfigMode = vi.fn(async () => ({ state, notes: [] as string[] }))
  const data = structuredClone(snapshot)
  const readSkills = vi.fn(async () => data)
  setConfigMode.mockImplementation(async () => {
    data.scopes.push({
      scope: { kind: 'space', spaceId: space.id },
      label: space.name,
      targets: [{ ...snapshot.scopes[0].targets[0], id: 'target-from-snapshot' }]
    })
    return { state, notes: [] }
  })
  mockMoly({ readSkills, setConfigMode, applySkillPreset: apply })
  const { container } = render(createElement(SpaceIsolationSection, { state, space }))
  await flush()
  await change(get(container, 'select[aria-label="Start with preset"]'), 'review')
  await click(button(container, 'Own set'))
  expect(setConfigMode).toHaveBeenCalledWith(space.id, { mode: 'own', from: 'base' })
  expect(apply).toHaveBeenCalledWith('review', ['target-from-snapshot'], true)
})
it('shows the notes about entries skipped while the own set was created', async () => {
  const state = defaultState()
  const space = createSpace(state, 'Space')
  const setConfigMode = vi.fn(async () => ({
    state,
    notes: ['Skipped claude/skills/loop: a link in a loop']
  }))
  mockMoly({ readSkills: async () => snapshot, setConfigMode })
  const { container } = render(createElement(SpaceIsolationSection, { state, space }))
  await flush()
  await click(button(container, 'Own set'))
  expect(container.textContent).toContain('Skipped claude/skills/loop')
})
it('renames, reorders and deletes through the preset page', async () => {
  const data = structuredClone(snapshot)
  data.presets.push({ id: 'build', name: 'Build', skills: [] })
  const remove = vi.fn(async () => {})
  const reorder = vi.fn(async () => {})
  mockMoly({
    readSkills: async () => data,
    saveSkillPreset: save,
    deleteSkillPreset: remove,
    reorderSkillPresets: reorder
  })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await clickSkillsSidebar(container, 'Review')
  await click(button(container, 'Rename'))
  expect(get(document, 'dialog').querySelector('input[type="checkbox"]')).toBeNull()
  await change(get(document, 'input[aria-label="Name"]'), 'Quality')
  await click(button(document, 'Save'))
  expect(save).toHaveBeenCalledWith({ id: 'review', name: 'Quality', skills: ['alpha', 'beta'] })
  await click(button(container, 'Move down'))
  expect(reorder).toHaveBeenCalledWith(['build', 'review'])
  await click(button(container, 'Delete'))
  expect(remove).toHaveBeenCalledWith('review')
})
it('turns off both vendors and displays failures and preserved-copy counts', async () => {
  apply.mockResolvedValueOnce({ changed: 1, skipped: 1, kept: 1, failed: [] })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await clickSkillsSidebar(container, 'Review')
  await click(button(container, 'Apply to…'))
  await click(button(get(document, 'dialog'), 'Turn off all'))
  expect(apply).toHaveBeenCalledWith('review', ['base:claude', 'base:codex'], false)
  expect(container.textContent).toContain('1 edited copies kept')
  apply.mockRejectedValueOnce(new Error('Target is unavailable'))
  await click(button(container, 'Apply to…'))
  await click(button(get(document, 'dialog'), 'Apply'))
  expect(get(document, 'dialog').textContent).toContain('Target is unavailable')
  expect(get(document, 'dialog').open).toBe(true)
})
it('does not apply the starting preset if switching config fails', async () => {
  const state = defaultState()
  const space = createSpace(state, 'Space')
  mockMoly({
    readSkills: async () => snapshot,
    setConfigMode: async () => {
      throw new Error('Config unavailable')
    },
    applySkillPreset: apply
  })
  const { container } = render(createElement(SpaceIsolationSection, { state, space }))
  await flush()
  await change(get(container, 'select[aria-label="Start with preset"]'), 'review')
  await click(button(container, 'Own set'))
  expect(apply).not.toHaveBeenCalled()
  expect(container.textContent).toContain('Config unavailable')
})

it('reports a preset failure after switching to own config and keeps the selected start source', async () => {
  const state = defaultState()
  const space = createSpace(state, 'Space')
  const setConfigMode = vi.fn(async () => ({ state, notes: [] as string[] }))
  apply.mockRejectedValueOnce(new Error('Preset unavailable'))
  mockMoly({ readSkills: async () => snapshot, setConfigMode, applySkillPreset: apply })
  const { container } = render(createElement(SpaceIsolationSection, { state, space }))
  await flush()
  await change(get(container, 'select[aria-label="Start with preset"]'), 'review')
  const from = Array.from(container.querySelectorAll('select')).find(
    (select) => select.value === 'base'
  )
  expect(from).toBeTruthy()
  if (!from) throw new Error('Start from select is missing')
  await change(from, 'empty')
  await click(button(container, 'Own set'))
  expect(setConfigMode).toHaveBeenCalledWith(space.id, { mode: 'own', from: 'empty' })
  expect(container.textContent).toContain(
    'The space switched to its own config, but the preset was not applied. Apply it from Skills. Preset unavailable'
  )
})
it('shows the scan failure and leaves preset choices empty', async () => {
  const state = defaultState()
  const space = createSpace(state, 'Space')
  mockMoly({
    readSkills: async () => {
      throw new Error('Scan failed')
    }
  })
  const { container } = render(createElement(SpaceIsolationSection, { state, space }))
  await flush()
  expect(container.querySelector('[role="alert"]')?.textContent).toBe('Scan failed')
  expect(container.querySelector('select[aria-label="Start with preset"]')).toBeNull()
})

it('lists each missing skill once until saving the preset refreshes the page', async () => {
  const data = structuredClone(snapshot)
  data.presets[0].skills = ['alpha', 'gone', 'gone']
  mockMoly({
    readSkills: async () => structuredClone(data),
    saveSkillPreset: async (preset: SkillsSnapshot['presets'][number]) => {
      data.presets = [{ ...preset, skills: preset.skills.filter((name) => name === 'alpha') }]
    }
  })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await clickSkillsSidebar(container, 'Review')
  const rows = [...container.querySelectorAll('.skills-table tr')]
  expect(rows.filter((row) => row.textContent?.includes('gone'))).toHaveLength(1)
  expect(rows.find((row) => row.textContent?.includes('gone'))?.textContent).toContain(
    'No longer in the library'
  )
  expect(rows.find((row) => row.textContent?.includes('alpha'))?.textContent).toContain(
    'alpha description'
  )
  await click(button(container, 'Rename'))
  await change(get(document, 'input[aria-label="Name"]'), 'Quality')
  await click(button(document, 'Save'))
  expect(container.textContent).not.toContain('No longer in the library')
  expect(container.querySelector('.skills-table')?.textContent).not.toContain('gone')
})
it('truncates long names in titles, the sidebar and pills while keeping counts separate and visible', async () => {
  const style = document.createElement('style')
  style.textContent = readFileSync('src/renderer/src/skills.css', 'utf8')
  document.head.append(style)
  try {
    const data = structuredClone(snapshot)
    const name = 'A'.repeat(80)
    data.presets[0].name = name
    mockMoly({ readSkills: async () => data })
    const { container } = render(createElement(SkillsScreen))
    await flush()
    const item = button(skillsSidebar(container), name)
    const itemLabel = get(item, 'span[title]')
    expect(itemLabel.textContent).toBe(name)
    expect(itemLabel.title).toBe(name)
    expect(itemLabel.classList.contains('truncate')).toBe(true)
    expect(itemLabel.classList.contains('min-w-0')).toBe(true)
    expect(get(item, 'span[class~="num"]').classList.contains('shrink-0')).toBe(true)
    await click(item)
    const title = get(get(container, 'section'), 'h2')
    const label = title.querySelector('.preset-name')
    expect(label?.textContent).toBe(name)
    if (!label) throw new Error('Preset name is missing')
    expect(label.getAttribute('title')).toBe(name)
    expect(label.classList.contains('truncate')).toBe(true)
    expect(getComputedStyle(label).minWidth).toBe('0px')
    expect(getComputedStyle(title).display).toBe('flex')
    await click(button(container, 'Base'))
    const pill = button(container, `${name} 1/2`)
    const pillLabel = pill.querySelector('.preset-name')
    expect(pillLabel?.textContent).toBe(name)
    if (!pillLabel) throw new Error('Preset pill name is missing')
    expect(pillLabel.classList.contains('truncate')).toBe(true)
    expect(getComputedStyle(pill).maxWidth).toBe('100%')
    expect(getComputedStyle(get(pill, 'span[class~="num"]')).flexShrink).toBe('0')
  } finally {
    style.remove()
  }
})

it('excludes missing and duplicate skills from sidebar preset counts and pill totals', async () => {
  const data = structuredClone(snapshot)
  data.presets[0].skills = ['alpha', 'alpha', 'beta', 'gone', 'gone']
  mockMoly({ readSkills: async () => data })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  const item = button(skillsSidebar(container), 'Review')
  expect(get(item, 'span[class~="num"]').textContent).toBe('2')
  await click(item)
  expect(button(container, 'Base 1/2')).toBeTruthy()
  await click(button(container, 'Base'))
  expect(button(container, 'Review 1/2')).toBeTruthy()
})
