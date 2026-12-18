// @vitest-environment jsdom
import { act, createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { SkillsScreen } from '../../src/renderer/src/components/skills/SkillsScreen'
import { SkillDetail } from '../../src/renderer/src/components/skills/SkillDetail'
import { button, click, flush, mockMoly, render, stubResizeObserver } from '../fixtures/dom'
import { target } from '../fixtures/skills'
import type { SkillsSnapshot } from '../../src/shared/types'
import {
  placementAction,
  sameSkillCount,
  skillPlaces
} from '../../src/renderer/src/components/skills/view-model'
import { useMoly } from '../../src/renderer/src/store'

const skill = {
  name: 'alpha',
  description: 'Review',
  tags: ['quality'],
  source: {
    kind: 'git' as const,
    url: 'https://example.test/repo',
    ref: 'main',
    subpath: 'skills/alpha',
    commit: 'abc123'
  },
  addedAt: '2026-11-14T00:00:00.000Z',
  sessionTokens: 15
}
const data: SkillsSnapshot = {
  packs: [],
  packErrors: [],
  presets: [],
  skillFlows: [],
  skills: [skill],
  scopes: [
    {
      scope: { kind: 'base' },
      label: 'Base',
      targets: ['claude', 'codex'].map((vendor) =>
        target(`base:${vendor}`, vendor as 'claude' | 'codex', `/base/${vendor}`, {
          alpha: vendor === 'claude' ? 'current' : 'edited'
        })
      )
    },
    {
      scope: { kind: 'project', projectId: 'p' },
      label: 'Project',
      targets: ['claude', 'codex'].map((vendor) =>
        target(`project:p:${vendor}`, vendor as 'claude' | 'codex', `/p/${vendor}`, {
          alpha: vendor === 'claude' ? 'absent' : 'foreign'
        })
      )
    }
  ]
}
const place = vi.fn(),
  remove = vi.fn(),
  open = vi.fn(),
  read = vi.fn(),
  readFiles = vi.fn()
beforeEach(() => {
  stubResizeObserver()
  vi.resetAllMocks()
  useMoly.setState({ ...useMoly.getInitialState(), skillsPage: 'library' }, true)
  read.mockResolvedValue({
    markdown: '---\nname: alpha\n---\n## Instructions\nUse **care**.\n<script>bad()</script>',
    formatIssues: [],
    runTokens: 25,
    long: false
  })
  readFiles.mockResolvedValue({
    path: '/library/alpha',
    files: ['SKILL.md', 'references/check.md'],
    truncated: false
  })
  place.mockResolvedValue({ state: 'current', path: '/placed', skipped: [] })
  remove.mockResolvedValue({ state: 'absent', path: '/removed', skipped: [] })
  mockMoly({
    readSkillEdits: async () => [
      { path: 'SKILL.md', before: 'old', after: 'edited', beforeMode: false, afterMode: false }
    ],
    readSkills: async () => structuredClone(data),
    readSkillDetail: read,
    readSkillFiles: readFiles,
    openSkillInEditor: open,
    placeSkill: place,
    removeSkill: remove
  })
})
async function show(): Promise<HTMLDivElement> {
  const { container } = render(createElement(SkillsScreen))
  await flush()
  button(container, 'alpha').focus()
  await click(button(container, 'alpha'))
  return container
}
it('opens on an overview built from the snapshot and the usage, with no SKILL.md read', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-10T00:00:00.000Z'))
  const usage = {
    skills: [{ name: 'alpha', calls: 12, lastCall: '2026-12-07T00:00:00.000Z' }],
    days: [],
    projects: []
  }
  mockMoly({
    readSkills: async () => structuredClone(data),
    readSkillDetail: read,
    readSkillUsageCache: async () => usage,
    refreshSkillUsage: async () => usage
  })
  try {
    const sheet = (await show()).querySelector('dialog')
    for (const value of [
      'Review',
      '12× in 30 days · last used 3d ago',
      'On in',
      'Base',
      '~15 tokens',
      'Remove from library'
    ])
      expect(sheet?.textContent).toContain(value)
    expect(sheet?.textContent).not.toContain('Project')
    expect(sheet?.textContent).not.toContain('https://example.test/repo')
    expect(read).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})
it('says when use is not counted instead of showing none', async () => {
  const sheet = (await show()).querySelector('dialog')
  expect(sheet?.textContent).toContain("Use unknown — Codex runs aren't counted yet")
  expect(sheet?.textContent).not.toContain('Not used in 30 days')
})
it('says Not in use on the overview for a skill on nowhere', async () => {
  const snapshot = structuredClone(data)
  snapshot.scopes[0].targets.forEach((target) => (target.states.alpha = 'absent'))
  mockMoly({ readSkills: async () => snapshot, readSkillDetail: read })
  const sheet = (await show()).querySelector('dialog')
  expect(sheet?.textContent).toContain('Not in use')
  expect(sheet?.querySelector('[aria-label^="Turn off"]')).toBeNull()
})
it('turns a skill off in one place from the overview for every agent there', async () => {
  const snapshot = structuredClone(data)
  snapshot.scopes[0].targets[1].states.alpha = 'current'
  mockMoly({ readSkills: async () => snapshot, readSkillDetail: read, removeSkill: remove })
  const container = await show()
  await click(button(container, 'Turn off alpha in Base'))
  expect(remove.mock.calls).toEqual([
    ['alpha', 'base:claude', false],
    ['alpha', 'base:codex', false]
  ])
})
it('lists and turns off a place where only Grok has the skill', async () => {
  const snapshot = structuredClone(data)
  snapshot.scopes[0].targets.forEach((target) => (target.states.alpha = 'absent'))
  snapshot.scopes[0].targets.push(target('base:grok', 'grok', '/base/grok', { alpha: 'current' }))
  expect(skillPlaces(snapshot.scopes, 'alpha').map(({ label }) => label)).toEqual(['Base'])
  mockMoly({ readSkills: async () => snapshot, readSkillDetail: read, removeSkill: remove })
  const container = await show()
  await click(button(container, 'Turn off alpha in Base'))
  expect(remove.mock.calls).toEqual([['alpha', 'base:grok', false]])
})
it('opens the review for an edited copy when turning off from the overview', async () => {
  const container = await show()
  await click(button(container, 'Turn off alpha in Base'))
  expect(remove).not.toHaveBeenCalled()
  expect(container.querySelector('.skills-decision')?.textContent).toContain(
    'alpha was edited in Base'
  )
})
it('removes the skill through the library confirmation and closes the details', async () => {
  const removeLibrarySkills = vi.fn(async () => {})
  mockMoly({ readSkills: async () => structuredClone(data), removeLibrarySkills })
  const container = await show()
  await click(button(container, 'Remove from library'))
  const confirm = container.querySelector('dialog.skill-detail .skills-decision')
  expect(confirm?.textContent).toContain('Remove alpha from the library?')
  act(() => confirm?.dispatchEvent(new Event('cancel', { cancelable: true, bubbles: true })))
  expect(container.querySelector('.skills-decision')).toBeNull()
  expect(container.querySelector('dialog.skill-detail[open]')).not.toBeNull()
  expect(removeLibrarySkills).not.toHaveBeenCalled()
  await click(button(container, 'Remove from library'))
  await click(button(container, 'Remove'))
  expect(removeLibrarySkills).toHaveBeenCalledWith(['alpha'])
  expect(container.querySelector('dialog.skill-detail')).toBeNull()
})
it('renders source, git subpath/version, date, tags and safe markdown on the Content tab', async () => {
  const container = await show()
  await click(button(container, 'Content'))
  expect(read).toHaveBeenCalledWith('alpha')
  const sheet = container.querySelector('dialog')
  expect(sheet?.textContent).toContain('skills/alpha')
  for (const value of ['https://example.test/repo', 'abc123', '14 Nov 2026', 'quality'])
    expect(sheet?.textContent).toContain(value)
  expect(sheet?.querySelector('h2')?.textContent).toBe('alpha')
  expect(sheet?.querySelector('strong')?.textContent).toBe('care')
  expect(sheet?.querySelector('script')).toBeNull()
  await click(button(container, 'Close skill details'))
  expect(container.querySelector('dialog')).toBeNull()
  expect(document.activeElement).toBe(button(container, 'alpha'))
})
it('shows the format warnings, the cost and the long hint without blocking the skill', async () => {
  read.mockResolvedValue({
    markdown: '---\nname: Alpha\n---\nBody',
    formatIssues: ['Name has capital letters — some agents skip it'],
    runTokens: 1200,
    long: true
  })
  const container = await show()
  const sheet = container.querySelector('dialog')
  expect(sheet?.textContent).toContain('~15 tokens')
  expect(sheet?.textContent).not.toContain('SKILL.md format')
  await click(button(container, 'Content'))
  expect(sheet?.textContent).toContain('Does not follow the SKILL.md format')
  expect(sheet?.textContent).toContain('Name has capital letters — some agents skip it')
  expect(sheet?.textContent).toContain('~1.2k tokens')
  expect(sheet?.textContent).toContain('Long — split reference into files')
})
it('shows no format warning or long hint for a skill that passes', async () => {
  const container = await show()
  await click(button(container, 'Content'))
  const sheet = container.querySelector('dialog')
  expect(sheet?.textContent).not.toContain('SKILL.md format')
  expect(sheet?.textContent).not.toContain('Long — split')
})
it('leaves out the session cost when the snapshot has no token count', async () => {
  const { container } = render(
    createElement(SkillDetail, {
      skill: { ...skill, sessionTokens: undefined },
      data,
      usage: null,
      close: vi.fn(),
      refresh: vi.fn()
    })
  )
  await flush()
  const sheet = container.querySelector('dialog')
  for (const value of ['Review', 'Use unknown', 'On in', 'Base', 'Remove from library'])
    expect(sheet?.textContent).toContain(value)
  expect(sheet?.textContent).not.toContain('Every session')
})
it('shows the snapshot fields on the Content tab before the disk read arrives', async () => {
  const detail = Promise.withResolvers<unknown>()
  read.mockImplementationOnce(() => detail.promise)
  const container = await show()
  await click(button(container, 'Content'))
  const sheet = container.querySelector('dialog')
  for (const value of ['https://example.test/repo', 'abc123', '14 Nov 2026', 'quality', 'Loading'])
    expect(sheet?.textContent).toContain(value)
  await act(async () =>
    detail.resolve({
      markdown: 'Body',
      formatIssues: [],
      runTokens: 25,
      long: false
    })
  )
  expect(sheet?.textContent).not.toContain('Loading')
})
it('opens from the scope row chevron and lists files, library path and editor action', async () => {
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'Base'))
  await click(button(container, 'Details for alpha'))
  expect(readFiles).not.toHaveBeenCalled()
  await click(button(container, 'Files'))
  expect(readFiles).toHaveBeenCalledWith('alpha')
  expect(container.querySelector('dialog')?.textContent).toContain('references/check.md')
  expect(container.querySelector('dialog')?.textContent).toContain('/library/alpha')
  expect(container.querySelector('dialog')?.textContent).not.toContain('Some files are not listed')
  await click(button(container, 'Open folder in editor'))
  expect(open).toHaveBeenCalledWith('alpha')
})
it('shows a file list failure and lists the files on retry', async () => {
  readFiles.mockRejectedValueOnce(new Error('Cannot list files'))
  const container = await show()
  await click(button(container, 'Files'))
  expect(container.querySelector('dialog')?.textContent).toContain('Cannot list files')
  await click(button(container, 'Retry'))
  expect(container.querySelector('dialog')?.textContent).toContain('references/check.md')
})
it('says when the file list leaves files out', async () => {
  readFiles.mockResolvedValue({ path: '/library/alpha', files: ['SKILL.md'], truncated: true })
  const container = await show()
  await click(button(container, 'Files'))
  expect(container.querySelector('dialog')?.textContent).toContain(
    'Some files are not listed here. Open the folder in the editor to see them all.'
  )
})
it.each([
  ['library', 'edited'],
  ['library', 'absent'],
  ['scope', 'edited'],
  ['scope', 'absent']
] as const)(
  'opens details at once and catches up a copy that became %s / %s',
  async (entry, state) => {
    const snapshot = structuredClone(data)
    const refreshed = Promise.withResolvers<SkillsSnapshot>()
    const readSkills = vi
      .fn()
      .mockResolvedValueOnce(structuredClone(snapshot))
      .mockImplementationOnce(() => refreshed.promise)
    mockMoly({ readSkills, readSkillDetail: read })
    const { container } = render(createElement(SkillsScreen))
    await flush()
    snapshot.scopes[0].targets[0].states.alpha = state
    if (entry === 'scope') await click(button(container, 'Base'))
    await click(button(container, entry === 'scope' ? 'Details for alpha' : 'alpha'))
    expect(container.querySelector('#skill-detail-title')?.textContent).toBe('alpha')
    expect(read).not.toHaveBeenCalled()
    expect(readSkills).toHaveBeenCalledTimes(2)
    await click(button(container, 'Per agent'))
    expect(container.textContent).toContain(
      'Normally a skill is on for every agent. Turn one off here to keep it for a single agent.'
    )
    expect(container.querySelector('dialog tbody td')?.textContent).toBe('On')
    await act(async () => refreshed.resolve(snapshot))
    const cell = container.querySelector('dialog tbody td')
    expect(cell?.textContent).toContain(state === 'edited' ? 'Edited' : 'Turn on')
    expect(
      button(container, `${state === 'edited' ? 'Review' : 'Turn on'} · Base · Claude`)
    ).toBeDefined()
    expect(cell?.textContent).not.toContain('Turn off')
    expect(read).not.toHaveBeenCalled()
  }
)
it('closes details for a skill the refresh no longer finds and keeps them closed when it returns', async () => {
  const refreshed = Promise.withResolvers<SkillsSnapshot>()
  const readSkills = vi
    .fn()
    .mockResolvedValueOnce(structuredClone(data))
    .mockImplementationOnce(() => refreshed.promise)
    .mockResolvedValue(structuredClone(data))
  let publish: (event: import('../../src/shared/types').MolyEvent) => void = () => {}
  mockMoly({
    readSkills,
    readSkillDetail: read,
    onEvent: (listener: typeof publish) => {
      publish = listener
      return () => {}
    }
  })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'alpha'))
  expect(container.querySelector('dialog')).not.toBeNull()
  await act(async () => refreshed.resolve({ ...structuredClone(data), skills: [] }))
  expect(container.querySelector('dialog')).toBeNull()
  await act(async () =>
    publish({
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
    })
  )
  await flush()
  expect(readSkills).toHaveBeenCalledTimes(3)
  expect(button(container, 'alpha')).toBeDefined()
  expect(container.querySelector('dialog')).toBeNull()
})

it('shows the target/vendor matrix and routes on, off, review and confirmed foreign replacement', async () => {
  const container = await show()
  await click(button(container, 'Per agent'))
  const matrix = container.querySelector('dialog table')
  expect(matrix?.querySelector('th')?.textContent).toBe('Where')
  expect(container.querySelector('dialog')?.textContent).not.toContain(
    'Changes reach sessions started after them.'
  )
  expect(matrix?.textContent).toContain('Claude')
  expect(matrix?.textContent).toContain('Codex')
  expect(matrix?.textContent).toContain('Edited')
  expect(matrix?.textContent).toContain('Not managed by Moly')
  await click(button(container, 'Turn off · Base · Claude'))
  expect(remove).toHaveBeenCalledWith('alpha', 'base:claude', false)
  await click(button(container, 'Turn on · Project · Claude'))
  expect(place).toHaveBeenCalledWith('alpha', 'project:p:claude', false)
  await click(button(container, 'Review · Base · Codex'))
  await click(button(container, 'Keep the edit'))
  expect(place).toHaveBeenCalledTimes(1)
  await click(button(container, 'Review · Base · Codex'))
  await click(button(container, 'Replace with library'))
  expect(place).toHaveBeenCalledWith('alpha', 'base:codex', true)
  await click(button(container, 'Replace · Project · Codex'))
  expect(place).toHaveBeenCalledTimes(2)
  await click(button(container, 'Cancel'))
  await click(button(container, 'Replace · Project · Codex'))
  await click(button(container, 'Replace with library'))
  expect(place).toHaveBeenCalledWith('alpha', 'project:p:codex', true)
})
it('omits Grok-only shared spaces from the placement matrix', async () => {
  const snapshot = structuredClone(data)
  snapshot.scopes.push({
    scope: { kind: 'space', spaceId: 'shared' },
    label: 'Shared',
    targets: [
      target('space:shared:grok', 'grok', '/home/shared/.agents/skills', { alpha: 'current' })
    ]
  })
  mockMoly({ readSkills: async () => snapshot, readSkillDetail: read })
  const container = await show()
  await click(button(container, 'Per agent'))
  expect(
    [...container.querySelectorAll('dialog tbody th[scope="row"]')].map((row) => row.textContent)
  ).toEqual(['Base', 'Project'])
})

it('shows read and editor failures and permits retry', async () => {
  read.mockRejectedValueOnce(new Error('Cannot read skill'))
  const container = await show()
  await click(button(container, 'Content'))
  expect(container.querySelector('dialog')?.textContent).toContain('Cannot read skill')
  await click(button(container, 'Retry'))
  expect(container.querySelector('dialog')?.textContent).toContain('Instructions')
  await click(button(container, 'Files'))
  open.mockRejectedValueOnce(new Error('Editor unavailable'))
  await click(button(container, 'Open folder in editor'))
  expect(container.querySelector('dialog')?.textContent).toContain('Editor unavailable')
})

it.each([
  { kind: 'folder' as const, path: '/source/alpha' },
  { kind: 'zip' as const, file: '/downloads/alpha.skill' }
])('shows $kind sources without git version metadata', async (source) => {
  mockMoly({
    readSkills: async () => ({ ...data, skills: [{ ...skill, source }] }),
    readSkillDetail: read
  })
  const container = await show()
  await click(button(container, 'Content'))
  expect(container.querySelector('dialog')?.textContent).toContain(
    source.kind === 'folder' ? source.path : source.file
  )
  expect(container.querySelector('dialog')?.textContent).not.toContain('Version')
})

it('refreshes matrix states after a change and shows out-of-date copies', async () => {
  const snapshot = structuredClone(data)
  snapshot.scopes[0].targets[0].states.alpha = 'outdated'
  mockMoly({
    readSkills: async () => structuredClone(snapshot),
    readSkillDetail: read,
    removeSkill: async () => {
      snapshot.scopes[0].targets[0].states.alpha = 'absent'
      return { state: 'absent', path: '/removed', skipped: [] }
    }
  })
  const container = await show()
  await click(button(container, 'Per agent'))
  expect(container.querySelector('dialog table')?.textContent).toContain('Out of date')
  await click(button(container, 'Turn off · Base · Claude'))
  expect(button(container, 'Turn on · Base · Claude')).toBeDefined()
  expect(container.querySelector('dialog table')?.textContent).not.toContain('Out of date')
})

it('disables writes while pending and reviews a copy edited since the last read', async () => {
  const placing = Promise.withResolvers<{ state: 'edited'; path: string; skipped: string[] }>()
  place.mockImplementationOnce(() => placing.promise)
  const container = await show()
  await click(button(container, 'Per agent'))
  await click(button(container, 'Turn on · Project · Claude'))
  expect(button(container, 'Turn off · Base · Claude').disabled).toBe(true)
  expect(button(container, 'Close skill details').disabled).toBe(true)
  await act(async () => placing.resolve({ state: 'edited', path: '/edited', skipped: [] }))
  expect(container.querySelector('.skills-decision')?.textContent).toContain(
    'alpha was edited in Project'
  )
  place.mockRejectedValueOnce(new Error('Cannot replace'))
  await click(button(container, 'Replace with library'))
  expect(container.querySelector('.skills-decision [role="alert"]')?.textContent).toContain(
    'Cannot replace'
  )
})

it('closes with Escape and ignores a late detail read after unmount', async () => {
  const container = await show()
  act(() =>
    container.querySelector('dialog')?.dispatchEvent(new Event('cancel', { cancelable: true }))
  )
  expect(container.querySelector('dialog')).toBeNull()
  const detail = Promise.withResolvers<unknown>()
  read.mockImplementationOnce(() => detail.promise)
  await click(button(container, 'alpha'))
  await click(button(container, 'Content'))
  await click(button(container, 'Close skill details'))
  await act(async () =>
    detail.resolve({
      markdown: 'late',
      formatIssues: [],
      runTokens: 0,
      long: false
    })
  )
  expect(container.querySelector('dialog')).toBeNull()
})

it.each(['Review · Base · Codex', 'Replace · Project · Codex'])(
  'cancels the nested confirmation for %s without closing the detail sheet',
  async (action) => {
    const container = await show()
    await click(button(container, 'Per agent'))
    await click(button(container, action))
    const decision = container.querySelector('.skills-decision')
    expect(decision).not.toBeNull()
    act(() => decision?.dispatchEvent(new Event('cancel', { cancelable: true, bubbles: true })))
    expect(container.querySelector('.skills-decision')).toBeNull()
    expect(container.querySelector('dialog.skill-detail[open]')).not.toBeNull()
  }
)
it.each([
  ['absent', 'turnOn'],
  ['edited', 'review'],
  ['foreign', 'replaceForeign'],
  ['current', 'turnOff'],
  ['outdated', 'turnOff']
] as const)('maps %s placement to %s', (state, action) => {
  expect(placementAction(state)).toBe(action)
})
it('uses the detail-specific fallback for an unknown load failure', async () => {
  read.mockRejectedValueOnce(null)
  const container = await show()
  await click(button(container, 'Content'))
  expect(container.querySelector('dialog')?.textContent).toContain(
    'Could not load this skill. Try again.'
  )
})

it('reloads library content and placement states after saving an edited copy from details', async () => {
  const snapshot = structuredClone(data)
  mockMoly({
    readSkills: async () => structuredClone(snapshot),
    readSkillDetail: read,
    readSkillEdits: async () => [
      { path: 'SKILL.md', before: 'old', after: 'new', beforeMode: false, afterMode: false }
    ],
    saveSkillEdits: async () => {
      snapshot.scopes[0].targets[1].states.alpha = 'current'
      read.mockResolvedValue({
        markdown: '# Saved content',
        formatIssues: [],
        runTokens: 25,
        long: false
      })
      return { updated: 1, edited: [], failed: [] }
    }
  })
  const container = await show()
  await click(button(container, 'Per agent'))
  await click(button(container, 'Review · Base · Codex'))
  await click(button(container, 'Save as library version'))
  expect(button(container, 'Turn off · Base · Codex')).toBeDefined()
  await click(button(container, 'Content'))
  expect(container.querySelector('dialog')?.textContent).toContain('Saved content')
})

it('counts identical foreign skills at other paths across all scopes', () => {
  const scopes = structuredClone(data.scopes)
  const original = {
    name: 'alpha',
    description: 'Review',
    path: '/base/claude/alpha',
    hash: 'same'
  }
  scopes[0].targets[0].foreign = [original, { ...original }]
  scopes[0].targets[1].foreign = [{ ...original, path: '/base/codex/alpha' }]
  scopes[1].targets[0].foreign = [
    { ...original, path: '/p/alpha' },
    { ...original, path: '/p/other', name: 'other' },
    { ...original, path: '/p/changed', hash: 'different' }
  ]
  expect(sameSkillCount(scopes, original)).toBe(2)
  expect(sameSkillCount(scopes, { ...original, hash: undefined })).toBe(0)
})
