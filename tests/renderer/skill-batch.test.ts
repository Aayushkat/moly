// @vitest-environment jsdom
import { createElement } from 'react'
import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { LibraryView } from '../../src/renderer/src/components/skills/LibraryView'
import { unknownUseText } from '../../src/renderer/src/components/skills/tidy-text'
import type {
  SkillPreset,
  SkillsSnapshot,
  SkillUpdatesSnapshot,
  SkillUsage
} from '../../src/shared/types'
import { target } from '../fixtures/skills'
import { button, change, click, flush, get, mockMoly, render } from '../fixtures/dom'
const data: SkillsSnapshot = {
  packs: [],
  packErrors: [],
  skills: ['alpha', 'beta'].map((name, i) => ({
    name,
    description: name,
    tags: i ? [] : ['quality'],
    source: { kind: 'folder', path: '/source' },
    addedAt: '2026-11-14T00:00:00.000Z'
  })),
  presets: [{ id: 'p', name: 'Quality', skills: ['alpha'] }],
  skillFlows: [],
  scopes: [
    {
      label: 'Base',
      scope: { kind: 'base' },
      targets: [
        target('base:claude', 'claude', '/base', { alpha: 'current', beta: 'absent' }),
        target('base:codex', 'codex', '/base/codex')
      ]
    }
  ]
}
const updates: SkillUpdatesSnapshot = {
  mode: 'notify',
  autoUpdated: [],
  lastCheck: null,
  checking: false,
  updates: [],
  errors: [],
  results: {}
}
const placed = { changed: 1, skipped: 0, kept: 0, failed: [] }
function view(
  api: object = {},
  snapshot = data,
  usage: SkillUsage | null = null
): ReturnType<typeof render> & {
  updateSnapshot: (data: SkillsSnapshot) => void
  refresh: ReturnType<typeof vi.fn>
  openDetail: ReturnType<typeof vi.fn>
  openPreset: ReturnType<typeof vi.fn>
} {
  mockMoly(api)
  const refresh = vi.fn(async () => {})
  const openDetail = vi.fn()
  const openPreset = vi.fn()
  const props = {
    data: snapshot,
    usage,
    updates,
    refresh,
    openDetail,
    openPreset,
    openUpdates: () => {}
  }
  const rendered = render(createElement(LibraryView, props))
  return {
    ...rendered,
    updateSnapshot: (data: SkillsSnapshot) =>
      rendered.rerender(createElement(LibraryView, { ...props, data })),
    refresh,
    openDetail,
    openPreset
  }
}
afterEach(() => {
  localStorage.clear()
  vi.useRealTimers()
})
const NOW = new Date('2026-12-10T12:00:00Z')
const threeDaysAgo = new Date(NOW.getTime() - 3 * 86_400_000).toISOString()
const used = (skills: SkillUsage['skills']): SkillUsage => ({ skills, days: [], projects: [] })
const withCodexSkill = (): SkillsSnapshot => {
  const snapshot = structuredClone(data)
  snapshot.skills.push({ ...snapshot.skills[1], name: 'gamma', description: 'gamma' })
  snapshot.scopes[0].targets[1].states = { gamma: 'current' }
  return snapshot
}
const cardNames = (container: HTMLElement): string[] =>
  [...container.querySelectorAll('article .skill-card-open')].map((card) => card.textContent ?? '')
async function select(container: HTMLElement): Promise<void> {
  await click(button(container, 'Select'))
  await click(get(container, 'input[type="checkbox"]'))
}
it('filters by tags and Untagged and combines search with tag filters', async () => {
  const { container } = view()
  await click(button(container, 'quality'))
  expect(container.querySelectorAll('article')).toHaveLength(1)
  expect(get(container, 'article').textContent).toContain('alpha')
  await change(get(container, 'input'), 'beta')
  expect(container.querySelectorAll('article')).toHaveLength(0)
  await change(get(container, 'input'), '')
  await click(button(container, 'Untagged'))
  expect(get(container, 'article').textContent).toContain('beta')
  expect(button(container, 'quality').getAttribute('aria-pressed')).toBe('false')
  await click(button(container, 'quality'))
  expect(get(container, 'article').textContent).toContain('alpha')
  expect(button(container, 'Untagged').getAttribute('aria-pressed')).toBe('false')
})
it('manages tag counts and renames or deletes a tag across the library', async () => {
  const renameSkillTag = vi.fn(async () => {})
  const { container, refresh } = view({ renameSkillTag })
  await click(button(container, 'Manage…'))
  expect(get(container, 'dialog').textContent).toContain('quality1')
  await click(button(get(container, 'dialog'), 'Rename'))
  await change(get(get(container, 'dialog'), 'input'), 'testing')
  await click(button(get(container, 'dialog'), 'Rename'))
  expect(renameSkillTag).toHaveBeenCalledWith('quality', 'testing')
  await click(button(get(container, 'dialog'), 'Delete tag'))
  expect(renameSkillTag).toHaveBeenCalledWith('quality', null)
  expect(refresh).toHaveBeenCalledTimes(2)
})
it('selects cards without opening details, tags selected skills and exits selection', async () => {
  const tagSkills = vi.fn(async () => {})
  const { container, openDetail } = view({ tagSkills })
  await select(container)
  expect(container.textContent).toContain('1 selected')
  expect(openDetail).not.toHaveBeenCalled()
  for (const name of ['Turn on in…', 'Tag', 'Add to preset', 'Export zip', 'Remove'])
    expect(button(container, name)).toBeDefined()
  await click(container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1])
  await click(button(container, 'Tag'))
  expect(get(get(container, 'dialog'), 'input').placeholder).toBe('e.g. frontend')
  await change(get(get(container, 'dialog'), 'input'), 'testing')
  await click(button(get(container, 'dialog'), 'Add'))
  expect(tagSkills).toHaveBeenCalledWith(['alpha', 'beta'], 'testing')
  expect(container.textContent).toContain('Tagged 2 skills')
  await click(button(container, 'Exit selection'))
  expect(container.querySelector('input[type="checkbox"]')).toBeNull()
})
it('adds selected skills to an existing preset without duplicates or creates a preset from the selection', async () => {
  const saveSkillPreset = vi
    .fn<(preset: SkillPreset) => Promise<void>>()
    .mockResolvedValue(undefined)
  const { container, openPreset } = view({ saveSkillPreset })
  await select(container)
  await click(button(container, 'Add to preset'))
  await click(button(get(container, 'dialog'), 'Quality'))
  expect(saveSkillPreset).toHaveBeenCalledWith(data.presets[0])
  await click(button(container, 'Add to preset'))
  await click(button(get(container, 'dialog'), '+ New preset'))
  expect(get(container, 'dialog').textContent).toContain('Starts with 1 selected skill.')
  expect(get(get(container, 'dialog'), 'input').placeholder).toBe('')
  await change(get(get(container, 'dialog'), 'input'), 'New')
  await click(button(get(container, 'dialog'), 'Create'))
  expect(saveSkillPreset).toHaveBeenLastCalledWith(
    expect.objectContaining({ name: 'New', skills: ['alpha'] })
  )
  expect(openPreset).toHaveBeenCalledExactlyOnceWith(saveSkillPreset.mock.calls.at(-1)?.[0].id)
  expect(container.querySelector('input[type="checkbox"]')).toBeNull()
})
it('turns on selected skills in the chosen scope for every agent with one batch call', async () => {
  const placeSkills = vi.fn(async () => placed)
  const { container } = view({ placeSkills })
  await select(container)
  await click(container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1])
  await click(button(container, 'Turn on in…'))
  expect(get(container, 'dialog').textContent).toContain('Turn on 2 skills')
  expect(get(container, 'dialog').querySelector('.preset-chip')).toBeNull()
  await click(button(get(container, 'dialog'), 'Turn on'))
  expect(placeSkills).toHaveBeenCalledExactlyOnceWith(
    ['alpha', 'beta'],
    ['base:claude', 'base:codex']
  )
  expect(container.textContent).toContain('Turned on 1 copy')
  expect(container.textContent).not.toContain('skipped')
})
it('exports the selection, reports the Downloads path, and requires confirmation with placement count before removing', async () => {
  const exportSkillZip = vi.fn(async () => '/Downloads/skills.zip')
  const removeLibrarySkills = vi.fn(async () => {})
  const { container } = view({ exportSkillZip, removeLibrarySkills })
  await select(container)
  await click(button(container, 'Export zip'))
  expect(exportSkillZip).toHaveBeenCalledWith(['alpha'])
  expect(container.textContent).toContain('/Downloads/skills.zip')
  await click(button(container, 'Remove'))
  expect(removeLibrarySkills).not.toHaveBeenCalled()
  expect(get(container, 'dialog').textContent).toContain('Remove alpha from the library?')
  expect(get(container, 'dialog').textContent).toContain(
    'It is on in 1 place. Those copies move to .molylab-trash too'
  )
  expect(get(container, 'dialog').querySelector('.mono')?.textContent).toBe('.molylab-trash')
  expect(get(container, 'dialog').querySelector('h2 svg')).not.toBeNull()
  await click(button(get(container, 'dialog'), 'Cancel'))
  expect(removeLibrarySkills).not.toHaveBeenCalled()
  await click(button(container, 'Remove'))
  await click(button(get(container, 'dialog'), 'Remove'))
  expect(removeLibrarySkills).toHaveBeenCalledWith(['alpha'])
  expect(container.querySelector('input[type="checkbox"]')).toBeNull()
})
it('removes one skill from its card through the same confirmation', async () => {
  const removeLibrarySkills = vi.fn(async () => {})
  const { container } = view({ removeLibrarySkills })
  await click(button(container, 'Remove beta'))
  expect(get(container, 'dialog').textContent).toContain('Remove beta from the library?')
  await click(button(get(container, 'dialog'), 'Remove'))
  expect(removeLibrarySkills).toHaveBeenCalledWith(['beta'])
})
it('removes one card in Select mode without changing the selection', async () => {
  const removeLibrarySkills = vi.fn(async () => {})
  const { container } = view({ removeLibrarySkills })
  await select(container)
  await click(button(container, 'Remove beta'))
  await click(button(get(container, 'dialog'), 'Cancel'))
  await click(button(container, 'Remove'))
  expect(get(container, 'dialog').textContent).toContain('Remove alpha from the library?')
  await click(button(get(container, 'dialog'), 'Cancel'))
  await click(button(container, 'Remove beta'))
  await click(button(get(container, 'dialog'), 'Remove'))
  expect(removeLibrarySkills).toHaveBeenCalledWith(['beta'])
  const boxes = container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')
  expect([...boxes].map((box) => box.checked)).toEqual([true, false])
})
it('drops a selected skill removed from its card and keeps the rest selected', async () => {
  const removeLibrarySkills = vi.fn(async () => {})
  const { container, updateSnapshot } = view({ removeLibrarySkills })
  await select(container)
  await click(container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1])
  await click(button(container, 'Remove alpha'))
  await click(button(get(container, 'dialog'), 'Remove'))
  expect(removeLibrarySkills).toHaveBeenCalledWith(['alpha'])
  updateSnapshot({ ...data, skills: data.skills.filter((skill) => skill.name !== 'alpha') })
  await flush()
  expect(container.textContent).toContain('1 selected')
  expect(get(container, 'input[type="checkbox"]').checked).toBe(true)
})
it('keeps errors visible with a retry and blocks repeated submissions while pending', async () => {
  const tagSkills = vi.fn().mockRejectedValue(new Error('Disk unavailable'))
  const { container } = view({ tagSkills })
  await select(container)
  await click(button(container, 'Tag'))
  await change(get(get(container, 'dialog'), 'input'), 'test')
  await click(button(get(container, 'dialog'), 'Add'))
  expect(get(container, 'dialog').textContent).toContain('Disk unavailable')
  tagSkills.mockImplementation(() => new Promise(() => {}))
  await click(button(get(container, 'dialog'), 'Add'))
  expect(button(get(container, 'dialog'), 'Add').disabled).toBe(true)
  await click(button(get(container, 'dialog'), 'Add'))
  expect(tagSkills).toHaveBeenCalledTimes(2)
  await flush()
})

it('selects a whole card and checkbox label once each', async () => {
  const { container } = view()
  await click(button(container, 'Select'))
  await click(get(container, 'article'))
  expect(get(container, 'input[type="checkbox"]').checked).toBe(true)
  await click(get(container, 'label[class="skill-card-select"]'))
  expect(get(container, 'input[type="checkbox"]').checked).toBe(false)
})
it('keeps a literal __untagged tag distinct from the Untagged filter', async () => {
  const snapshot = structuredClone(data)
  snapshot.skills[0].tags = ['__untagged']
  const { container } = view({}, snapshot)
  await click(button(container, '__untagged'))
  expect(get(container, 'article').textContent).toContain('alpha')
  await click(button(container, '__untagged'))
  await click(button(container, 'Untagged'))
  expect(get(container, 'article').textContent).toContain('beta')
})

it('drops filters for removed or renamed tags permanently', async () => {
  const { container, updateSnapshot } = view()
  await click(button(container, 'quality'))
  const renamed = structuredClone(data)
  renamed.skills[0].tags = ['testing']
  updateSnapshot(renamed)
  expect(container.querySelectorAll('article')).toHaveLength(2)
  updateSnapshot(data)
  expect(button(container, 'quality').getAttribute('aria-pressed')).toBe('false')
  expect(container.querySelectorAll('article')).toHaveLength(2)
})

it('shows the unplaced remove copy and plural selection title', async () => {
  const { container } = view()
  await click(button(container, 'Select'))
  await click(container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1])
  await click(button(container, 'Remove'))
  expect(get(container, 'dialog').textContent).toContain('Remove beta from the library?')
  expect(get(container, 'dialog').textContent).toContain(
    'It is not on anywhere. Nothing is deleted outright.'
  )
  await click(button(get(container, 'dialog'), 'Cancel'))
  await click(get(container, 'input[type="checkbox"]'))
  await click(button(container, 'Remove'))
  expect(get(container, 'dialog').textContent).toContain('Remove 2 skills from the library?')
})

it('reports refused copies, and keeps the dialog open with every copy that failed', async () => {
  const placeSkills = vi
    .fn()
    .mockResolvedValueOnce({ ...placed, failed: [{ path: '/base/beta', message: 'Blocked' }] })
    .mockResolvedValueOnce({ ...placed, changed: 0, skipped: 2 })
  const { container } = view({ placeSkills })
  await select(container)
  await click(button(container, 'Turn on in…'))
  await click(button(get(container, 'dialog'), 'Turn on'))
  expect(get(container, 'dialog').textContent).toContain('/base/beta: Blocked')
  await click(button(get(container, 'dialog'), 'Turn on'))
  expect(container.querySelector('dialog')).toBeNull()
  expect(container.textContent).toContain('Turned on 0 copies; 2 skipped (not managed)')
})

const hiddenSelectionCases = [
  ['search', 'Tag'],
  ['search', 'Export zip'],
  ['search', 'Add to preset'],
  ['search', 'Turn on in…'],
  ['search', 'Remove'],
  ['tag', 'Tag']
] as const

it.each(hiddenSelectionCases)(
  'drops hidden selection permanently after a %s filter before %s',
  async (filter, action) => {
    const tagSkills = vi.fn(async () => {})
    const exportSkillZip = vi.fn(async () => '/Downloads/skills.zip')
    const saveSkillPreset = vi.fn(async () => {})
    const placeSkills = vi.fn(async () => placed)
    const removeLibrarySkills = vi.fn(async () => {})
    const snapshot = structuredClone(data)
    snapshot.presets[0].skills = []
    const { container } = view(
      { tagSkills, exportSkillZip, saveSkillPreset, placeSkills, removeLibrarySkills },
      snapshot
    )
    await select(container)
    if (filter === 'search') await change(get(container, 'input'), 'beta')
    else await click(button(container, 'Untagged'))
    expect(container.querySelector('.skills-batch')).toBeNull()
    await click(get(container, 'input[type="checkbox"]'))
    expect(container.textContent).toContain('1 selected')
    if (filter === 'search') await change(get(container, 'input'), '')
    else await click(button(container, 'Untagged'))
    expect(get(container, 'input[aria-label="alpha"]').checked).toBe(false)
    await click(button(container, action))
    if (action === 'Export zip') expect(exportSkillZip).toHaveBeenCalledExactlyOnceWith(['beta'])
    else {
      const dialog = get(container, 'dialog')
      if (action === 'Tag') {
        await change(get(dialog, 'input'), 'testing')
        await click(button(dialog, 'Add'))
        expect(tagSkills).toHaveBeenCalledExactlyOnceWith(['beta'], 'testing')
      } else if (action === 'Add to preset') {
        await click(button(dialog, 'Quality'))
        expect(saveSkillPreset).toHaveBeenCalledExactlyOnceWith({
          ...snapshot.presets[0],
          skills: ['beta']
        })
      } else if (action === 'Turn on in…') {
        expect(dialog.textContent).toContain('Turn on 1 skill')
        await click(button(dialog, 'Turn on'))
        expect(placeSkills).toHaveBeenCalledExactlyOnceWith(['beta'], ['base:claude', 'base:codex'])
      } else {
        expect(dialog.textContent).toContain('Remove beta from the library?')
        await click(button(dialog, 'Remove'))
        expect(removeLibrarySkills).toHaveBeenCalledExactlyOnceWith(['beta'])
      }
    }
  }
)

it.each([2, 5, 7])(
  'caps the batch Remove confirmation at five names for %i skills',
  async (count) => {
    const removeLibrarySkills = vi.fn(async () => {})
    const snapshot = structuredClone(data)
    snapshot.skills = Array.from({ length: count }, (_, index) => ({
      ...data.skills[0],
      name: `skill-${index}`
    }))
    const names = snapshot.skills.map((skill) => skill.name)
    const { container } = view({ removeLibrarySkills }, snapshot)
    await click(button(container, 'Select'))
    for (const checkbox of container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'))
      await click(checkbox)
    await click(button(container, 'Remove'))
    const dialog = get(container, 'dialog')
    expect(
      [...dialog.querySelectorAll('.skill-remove-names li')].map((item) => item.textContent)
    ).toEqual([...names.slice(0, 5), ...(count > 5 ? [`and ${count - 5} more`] : [])])
    expect(removeLibrarySkills).not.toHaveBeenCalled()
    await click(button(dialog, 'Remove'))
    expect(removeLibrarySkills).toHaveBeenCalledExactlyOnceWith(names)
  }
)

it('truncates long tags in cards, filters and Manage tags while preserving counts and actions', async () => {
  const style = document.createElement('style')
  style.textContent = readFileSync('src/renderer/src/skills.css', 'utf8')
  document.head.append(style)
  try {
    const tag = 'a'.repeat(80)
    const snapshot = structuredClone(data)
    snapshot.skills[0].tags = [tag]
    const renameSkillTag = vi.fn(async () => {})
    const { container } = view({ renameSkillTag }, snapshot)
    const chip = button(container, tag)
    await click(button(container, 'Manage…'))
    const dialog = get(container, 'dialog')
    const row = get(dialog, 'div[class="skill-tag-row"]')
    const cardTag = container.querySelector('.skill-card .skill-tags span')
    const managedTag = row.querySelector('.skill-tags span')
    for (const label of [cardTag, chip, managedTag]) {
      if (!(label instanceof HTMLElement)) throw new Error('Missing tag label')
      expect(label.textContent).toBe(tag)
      expect(label.title).toBe(tag)
      expect(label.classList.contains('truncate')).toBe(true)
      expect(getComputedStyle(label).maxWidth).toBe('100%')
    }
    expect(getComputedStyle(chip).lineHeight).toBe(getComputedStyle(chip).height)
    const tags = get(row, 'span[class="skill-tags"]')
    expect(getComputedStyle(tags).minWidth).toBe('0px')
    for (const control of [get(row, 'span[class~="num"]'), ...row.querySelectorAll('button')]) {
      expect(getComputedStyle(control).flexShrink).toBe('0')
    }
    expect(get(row, 'span[class~="num"]').textContent).toBe('1')
    await click(button(dialog, 'Rename'))
    expect(get(dialog, 'input').value).toBe(tag)
    await change(get(dialog, 'input'), 'short')
    await click(button(dialog, 'Rename'))
    expect(renameSkillTag).toHaveBeenCalledWith(tag, 'short')
    await click(button(dialog, 'Delete tag'))
    expect(renameSkillTag).toHaveBeenCalledWith(tag, null)
  } finally {
    style.remove()
  }
})

it('shows each card’s use in words with its own icon, opens Most used and keeps the chosen order', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  localStorage.setItem('moly.skills.librarySort', 'popular')
  const history = used([{ name: 'beta', calls: 12, lastCall: threeDaysAgo }])
  const first = view({}, withCodexSkill(), history)
  expect(cardNames(first.container)).toEqual(['beta', 'alpha', 'gamma'])
  const uses = [...first.container.querySelectorAll('.skill-use')]
  expect(uses.map((use) => use.textContent)).toEqual([
    '12× in 30 days · last used 3d ago',
    'Not used in 30 days',
    unknownUseText(['codex'])
  ])
  expect(new Set(uses.map((use) => use.querySelector('svg')?.getAttribute('class'))).size).toBe(3)
  await change(get(first.container, 'select'), 'name')
  expect(cardNames(first.container)).toEqual(['alpha', 'beta', 'gamma'])
  first.unmount()
  const again = view({}, withCodexSkill(), history)
  expect(get(again.container, 'select').value).toBe('name')
  expect(cardNames(again.container)).toEqual(['alpha', 'beta', 'gamma'])
})

it('says use is not counted yet while history loads, never a zero or an empty unused list', async () => {
  const { container } = view()
  expect([...container.querySelectorAll('.skill-use')].map((use) => use.textContent)).toEqual([
    'Use not counted yet',
    'Use not counted yet'
  ])
  await click(button(container, 'Not used in 30 days'))
  expect(container.querySelector('article')).toBeNull()
  expect(container.textContent).toContain('Use is not counted yet, so no skill shows as unused.')
})

it('filters skills not used in 30 days and removes them in one batch', async () => {
  const removeLibrarySkills = vi.fn(async () => {})
  const snapshot = withCodexSkill()
  snapshot.skills.push({ ...snapshot.skills[1], name: 'delta', description: 'delta' })
  const { container } = view({ removeLibrarySkills }, snapshot, used([]))
  await click(button(container, 'Not used in 30 days'))
  expect(cardNames(container)).toEqual(['alpha', 'beta', 'delta'])
  await click(button(container, 'Select'))
  for (const box of container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) {
    await click(box)
  }
  await click(button(container, 'Remove'))
  expect(get(container, 'dialog').textContent).toContain('Remove 3 skills from the library?')
  await click(button(get(container, 'dialog'), 'Remove'))
  expect(removeLibrarySkills).toHaveBeenCalledWith(['alpha', 'beta', 'delta'])
})
