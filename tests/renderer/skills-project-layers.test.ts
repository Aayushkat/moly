// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import App from '../../src/renderer/src/App'
import { defaultState } from '../../src/main/store'
import { openSkillsPage, useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import { sizeLabel } from '../../src/renderer/src/format'
import {
  placeRows,
  projectLayers,
  type PlaceWorld
} from '../../src/renderer/src/components/skills/places'
import { estimateTokens } from '../../src/shared/skill-tokens'
import {
  scopeKey,
  type AppState,
  type ForeignSkill,
  type PackSkill,
  type ProjectSkill,
  type SkillPack,
  type SkillsScope,
  type SkillsSnapshot
} from '../../src/shared/types'
import {
  button,
  change,
  click,
  flush,
  get,
  mockMoly,
  render,
  stubResizeObserver,
  stubScrollIntoView
} from '../fixtures/dom'
import { target } from '../fixtures/skills'

const skill = (name: string, estimatedTokens = 10): PackSkill => ({
  name,
  description: `${name} skill`,
  path: `/skills/${name}`,
  size: 100,
  estimatedTokens
})
const pack = (
  id: string,
  kind: SkillPack['kind'],
  name: string,
  skills: PackSkill[],
  size = 2048,
  source = name
): SkillPack => ({ id, kind, name, source, skills, size, oldVersionsSize: 0 })

const tools = pack('plugin:tools@m', 'plugin', 'tools', [skill('brainstorming')], 2048, 'tools@m')
const kit = pack('suite:/base/claude/skills/kit', 'suite', 'kit', [
  skill('review', 30),
  skill('ship', 30)
])
const big = pack('single', 'single', 'big', [skill('alpha'), skill('beta')], 60_000_000)
const heavy = pack(
  'single:heavy',
  'single',
  'heavy',
  [{ ...skill('giant'), size: 52_000_000 }, skill('light')],
  52_000_100
)
const docs = pack('suite:/base/claude/skills/docs', 'suite', 'docs', [skill('notes')])

const base: SkillsScope = {
  scope: { kind: 'base' },
  label: 'All spaces',
  targets: [target('base:claude', 'claude', '/base/claude/skills')]
}
const space: SkillsScope = {
  scope: { kind: 'space', spaceId: 'own' },
  label: 'Own',
  targets: [
    target('space:own:claude', 'claude', '/own/claude/skills', { review: 'current' }),
    target('space:own:codex', 'codex', '/own/codex/skills', { review: 'current' })
  ]
}
const written = {
  name: 'deploy-check',
  description: 'Use before deploying.',
  path: '/repo/.claude/skills/deploy-check'
}
const repo: SkillsScope = {
  scope: { kind: 'project', projectId: 'repo' },
  label: 'repo',
  targets: [
    target('project:repo:claude', 'claude', '/repo/.claude/skills', { ship: 'current' }, [written]),
    target('project:repo:codex', 'codex', '/repo/.agents/skills', { ship: 'current' }, [
      { ...written, path: '/repo/.agents/skills/deploy-check' }
    ])
  ]
}
const library = ['review', 'ship', 'alpha', 'beta', 'notes', 'giant', 'light', 'colossus'].map(
  (name) => ({
    name,
    description: `${name} skill`,
    tags: [],
    source: { kind: 'adopted' as const, path: `/${name}` },
    addedAt: '2026-11-14T00:00:00.000Z',
    size: name === 'colossus' || name === 'giant' ? 52_000_000 : 100
  })
)

const world: PlaceWorld = {
  scopes: [base, space, repo],
  packs: [tools, kit, big, heavy, docs],
  skills: library,
  spaces: [{ id: 'own', configMode: 'own', plugins: { enabled: ['tools@m'], disabled: [] } }],
  projects: [{ id: 'repo', spaceId: 'own' }],
  plugins: [{ id: 'tools@m', enabledInBase: false }],
  setPlugins: { own: [{ id: 'tools@m', enabledInBase: false }] }
}

const snapshot: SkillsSnapshot = {
  scopes: world.scopes,
  packs: world.packs,
  packErrors: [],
  skills: library,
  presets: [],
  skillFlows: []
}

const writtenSkills: ProjectSkill[] = [
  {
    name: 'deploy-check',
    description: 'Use before deploying.',
    by: { kind: 'you' },
    at: '2026-11-14T10:00:00Z',
    branch: null,
    taskId: null
  },
  {
    name: 'release-notes',
    description: 'Drafts release notes.',
    by: { kind: 'task', agent: 'codex', task: 'Release flow' },
    at: '2026-11-15T10:00:00Z',
    branch: 'release-flow',
    taskId: 't1'
  }
]

function appState(): AppState {
  const state = defaultState()
  const [first] = state.spaces
  state.spaces = [
    {
      ...first,
      id: 'own',
      name: 'Own',
      configMode: 'own',
      ownConfigDir: '/own',
      plugins: { enabled: ['tools@m'], disabled: [] }
    }
  ]
  state.projects = [
    {
      id: 'repo',
      spaceId: 'own',
      name: 'repo',
      slug: 'repo',
      repoPath: '/repo',
      secrets: [],
      overrides: {}
    }
  ]
  return state
}

const setPlaceSkills = vi.fn(async () => ({ changed: 1, skipped: 0, kept: 0, failed: [] }))
const readProjectSkills = vi.fn(async () => writtenSkills)
const createProjectSkill = vi.fn(async () => {})
const openProjectSkill = vi.fn(async () => {})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-16T10:00:00Z'))
  stubResizeObserver()
  stubScrollIntoView()
  for (const mock of [setPlaceSkills, readProjectSkills, createProjectSkill, openProjectSkill])
    mock.mockClear()
  useMoly.setState(
    { ...useMoly.getInitialState(), state: appState(), settingsView: 'config' },
    true
  )
  mockMoly({
    getMemory: async () => null,
    readSkills: async () => structuredClone(snapshot),
    listPlugins: async () => world.plugins,
    setPlaceSkills,
    readProjectSkills,
    createProjectSkill,
    openProjectSkill
  })
})
afterEach(() => {
  vi.useRealTimers()
  act(() => useMoly.setState(useMoly.getInitialState(), true))
})

async function openPlace(scope: SkillsScope): Promise<{ nav: HTMLElement; page: HTMLElement }> {
  const { container } = render(createElement(App))
  await flush()
  await act(async () => openSkillsPage(scopeKey(scope.scope)))
  await flush()
  return {
    nav: get(container, `nav[aria-label="${t('skills.sidebar')}"]`),
    page: get(container, `section[aria-label="${t('skills.placePage')}"]`)
  }
}

const check = (nav: HTMLElement, name: string): HTMLButtonElement =>
  get(nav, `button[role="checkbox"][aria-label="${name}"]`)

it('splits what a project gets into its space’s part, what it adds and what it wrote', () => {
  const row = placeRows(world).find((candidate) => candidate.key === scopeKey(repo.scope))
  const layers = row && projectLayers(world, row)
  expect(layers?.space.label).toBe('Own')
  expect([layers?.fromSpace, layers?.added]).toEqual([2, 2])
  expect(layers?.parts.map((part) => [part.pack?.name ?? null, part.layer, part.tokens])).toEqual([
    ['kit', 'space', 30],
    ['kit', 'added', 30],
    ['tools', 'space', 10],
    [null, 'written', estimateTokens(written.name, written.description)]
  ])
  expect(layers?.packs.get(tools.id)).toEqual({ full: true, added: 0 })
  expect(layers?.packs.get(kit.id)).toEqual({ full: false, added: 1 })
  const spaceRow = placeRows(world).find((candidate) => candidate.key === scopeKey(space.scope))
  expect(spaceRow && projectLayers(world, spaceRow)).toBeNull()
})

it('says a project gets its space plus what is added, with the space’s part dimmed', async () => {
  const { page } = await openPlace(repo)
  expect(page.textContent).toContain(t('skills.whoProject', { space: 'Own' }))
  expect(get(page, 'p[class="skills-lede"]').textContent).toContain(
    t('skills.layersLede', { space: 'Own', fromSpace: 2, added: 2 })
  )
  const parts = [...page.querySelectorAll<HTMLButtonElement>('.skills-stack > button')]
  expect(parts.map((part) => [part.getAttribute('aria-label'), part.className])).toEqual([
    [t('skills.layerPart.space', { name: 'kit' }), 'is-faded'],
    [t('skills.layerPart.added', { name: 'kit' }), ''],
    [t('skills.layerPart.space', { name: 'tools' }), 'is-faded'],
    [t('skills.layerWritten'), 'is-written']
  ])
  expect(
    [...page.querySelectorAll('.skills-legend > span')].map((item) => item.textContent)
  ).toEqual([
    t('skills.layerSpace', { space: 'Own' }),
    t('skills.layerAdded'),
    t('skills.layerWritten')
  ])
})

it('locks packs the space turns on fully and lets the project add the rest on top', async () => {
  const { nav } = await openPlace(repo)
  expect(nav.textContent).toContain(t('skills.addedIn', { place: 'repo' }))
  const locked = check(nav, 'tools')
  expect([locked.disabled, locked.title, locked.getAttribute('aria-checked')]).toEqual([
    true,
    t('skills.comesFrom', { space: 'Own' }),
    'true'
  ])
  expect(locked.closest('li')?.textContent).toContain(t('skills.fixedWord.space'))
  const added = check(nav, 'kit')
  expect([added.disabled, added.getAttribute('aria-checked')]).toEqual([false, 'true'])
  expect(added.closest('li')?.textContent).toContain(t('skills.packAdded', { count: 1 }))
  await click(added)
  expect(setPlaceSkills).toHaveBeenLastCalledWith(
    { kind: 'project', projectId: 'repo' },
    ['ship'],
    null,
    false
  )
  const free = check(nav, 'docs')
  expect([free.disabled, free.getAttribute('aria-checked')]).toEqual([false, 'false'])
  await click(free)
  expect(setPlaceSkills).toHaveBeenLastCalledWith(
    { kind: 'project', projectId: 'repo' },
    ['notes'],
    null,
    true
  )
})

it('refuses a pack over 50 MB for a repository and offers its space or single skills', async () => {
  expect([sizeLabel(60_000_000), sizeLabel(1_100_000_000)]).toEqual(['60 MB', '1.1 GB'])
  const { nav, page } = await openPlace(repo)
  await click(check(nav, 'big'))
  const dialog = get(document.body, 'dialog[open]')
  expect(get(dialog, 'h2').textContent).toBe(t('skills.tooBigTitle', { name: 'big' }))
  expect(dialog.textContent).toContain(
    t('skills.tooBigBody', { name: 'big', size: '60 MB', space: 'Own' })
  )
  expect(setPlaceSkills).not.toHaveBeenCalled()
  await click(button(dialog, t('skills.pickSingles')))
  expect(document.querySelector('dialog[open]')).toBeNull()
  expect(page.querySelector('.skills-panel h3')?.textContent).toBe('big')
  await click(check(nav, 'big'))
  await click(
    button(get(document.body, 'dialog[open]'), t('skills.turnOnInSpace', { space: 'Own' }))
  )
  expect(setPlaceSkills).toHaveBeenCalledOnce()
  expect(setPlaceSkills).toHaveBeenCalledWith(
    { kind: 'space', spaceId: 'own' },
    ['alpha', 'beta'],
    null,
    true
  )
})

it('refuses a single skill over 50 MB for a repository and copies nothing', async () => {
  const { nav } = await openPlace(repo)
  await click(
    [...nav.querySelectorAll<HTMLButtonElement>('button.truncate')].filter(
      (item) => item.textContent === 'heavy'
    )[0]
  )
  await click(
    get(
      document.body,
      `button[role="switch"][aria-label="${t('skills.switchLabel', { name: 'giant' })}"]`
    )
  )
  const dialog = get(document.body, 'dialog[open]')
  expect(get(dialog, 'h2').textContent).toBe(t('skills.tooBigTitle', { name: 'giant' }))
  expect(dialog.textContent).toContain(
    t('skills.tooBigSkillBody', { name: 'giant', size: '52 MB', space: 'Own' })
  )
  expect(setPlaceSkills).not.toHaveBeenCalled()
  await click(button(dialog, t('skills.turnOnInSpace', { space: 'Own' })))
  expect(setPlaceSkills).toHaveBeenCalledOnce()
  expect(setPlaceSkills).toHaveBeenCalledWith(
    { kind: 'space', spaceId: 'own' },
    ['giant'],
    null,
    true
  )
})

it('refuses a library-only skill over 50 MB for a project without a pack scan', async () => {
  await openPlace(repo)
  await click(
    get(
      document.body,
      `button[role="switch"][aria-label="${t('skills.switchLabel', { name: 'colossus' })}"]`
    )
  )
  const dialog = get(document.body, 'dialog[open]')
  expect(get(dialog, 'h2').textContent).toBe(t('skills.tooBigTitle', { name: 'colossus' }))
  expect(dialog.textContent).toContain(
    t('skills.tooBigSkillBody', { name: 'colossus', size: '52 MB', space: 'Own' })
  )
  expect(setPlaceSkills).not.toHaveBeenCalled()
})

it('refuses a library-table switch for a skill over 50 MB on a project and copies nothing', async () => {
  await openPlace(repo)
  await click(
    get(
      document.body,
      `button[role="switch"][aria-label="${t('skills.switchLabel', { name: 'giant' })}"]`
    )
  )
  const dialog = get(document.body, 'dialog[open]')
  expect(get(dialog, 'h2').textContent).toBe(t('skills.tooBigTitle', { name: 'giant' }))
  expect(setPlaceSkills).not.toHaveBeenCalled()
  await click(button(dialog, t('skills.turnOnInSpace', { space: 'Own' })))
  expect(setPlaceSkills).toHaveBeenCalledWith(
    { kind: 'space', spaceId: 'own' },
    ['giant'],
    null,
    true
  )
})

it('lists skills written for the project with who added them, when, and a task’s branch', async () => {
  const { page } = await openPlace(repo)
  expect(readProjectSkills).toHaveBeenCalledWith('repo')
  const section = get(page, `section[aria-label="${t('skills.writtenTitle')}"]`)
  const rows = [...section.querySelectorAll<HTMLElement>('li')]
  expect(rows.map((row) => get(row, 'b').textContent)).toEqual(['deploy-check', 'release-notes'])
  expect(rows[0].textContent).toContain(`${t('skills.byYou')} · 2d`)
  expect(rows[0].textContent).not.toContain(t('skills.onBranch', { branch: 'release-flow' }))
  expect(rows[1].textContent).toContain(
    `${t('skills.byTask', { agent: 'Codex', task: 'Release flow' })} · 1d`
  )
  const branch = get(rows[1], 'span[class="skill-state edited"]')
  expect([branch.textContent, branch.title]).toEqual([
    t('skills.onBranch', { branch: 'release-flow' }),
    t('skills.onBranchTitle')
  ])
  await click(button(rows[1], t('skills.openSkillFile', { name: 'release-notes' })))
  expect(openProjectSkill).toHaveBeenCalledWith('repo', 'release-notes', 't1')
  readProjectSkills.mockResolvedValueOnce([])
  const { page: empty } = await openPlace(repo)
  expect(empty.textContent).toContain(t('skills.writtenNone'))
})

it('creates a new project skill from a name and when to use it, and shows a refusal', async () => {
  const { page } = await openPlace(repo)
  await click(button(page, t('skills.newProjectSkill')))
  const dialog = get(document.body, 'dialog[open]')
  expect(get(dialog, 'h2').textContent).toBe(t('skills.newSkillTitle', { project: 'repo' }))
  await change(get(dialog, `input[aria-label="${t('skills.newSkillName')}"]`), 'deploy-check')
  const when = get(dialog, `textarea[aria-label="${t('skills.newSkillWhen')}"]`)
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
    setter?.call(when, 'Use before deploying.')
    when.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(dialog.textContent).toContain('.claude/skills/deploy-check/SKILL.md')
  expect(dialog.textContent).toContain(t('skills.newSkillCommitted'))
  const refusal = t('skills.format.nameCapitals')
  createProjectSkill.mockRejectedValueOnce(
    new Error(`Error invoking remote method 'createProjectSkill': Error: ${refusal}`)
  )
  await click(button(dialog, t('skills.createAndOpen')))
  expect(get(dialog, 'div[role="alert"]').textContent).toContain(refusal)
  expect(dialog.open).toBe(true)
  expect(openProjectSkill).not.toHaveBeenCalled()
  readProjectSkills.mockClear()
  openProjectSkill.mockRejectedValueOnce(
    new Error(`Error invoking remote method 'openProjectSkill': Error: ${t('skills.editorFailed')}`)
  )
  await click(button(dialog, t('skills.createAndOpen')))
  expect(createProjectSkill).toHaveBeenLastCalledWith(
    'repo',
    'deploy-check',
    'Use before deploying.'
  )
  expect(document.querySelector('dialog[open]')).toBeNull()
  expect(readProjectSkills).toHaveBeenCalledWith('repo')
  expect(openProjectSkill).toHaveBeenCalledWith('repo', 'deploy-check', null)
  const section = get(page, `section[aria-label="${t('skills.writtenTitle')}"]`)
  expect(get(section, 'div[role="alert"]').textContent).toContain(t('skills.editorFailed'))
})

it('never lists skills written for the project as not managed by Moly', async () => {
  const { page } = await openPlace(repo)
  const screen = page.parentElement ?? page
  const unmanaged = [...screen.querySelectorAll('.skills-foreign')].filter(
    (section) => section.querySelector('h3')?.textContent === t('skills.newSkillsSection')
  )
  expect(unmanaged).toEqual([])
  expect(screen.textContent).toContain('deploy-check')
})

const writtenSkill = (name: string): ForeignSkill => ({
  name,
  description: `${name} skill`,
  path: `/repo/.claude/skills/${name}`,
  key: `/repo/.claude/skills/${name}`,
  hash: `hash-${name}`
})

async function openProjectWith(
  foreign: ForeignSkill[],
  suites: SkillsScope['targets'][number]['suites'] = []
): Promise<HTMLElement> {
  const project: SkillsScope = {
    ...repo,
    targets: [
      {
        ...target('project:repo:claude', 'claude', '/repo/.claude/skills', {}, foreign),
        suites
      }
    ]
  }
  mockMoly({
    readSkills: async () => structuredClone({ ...snapshot, scopes: [base, space, project] })
  })
  const { page } = await openPlace(project)
  return page.parentElement ?? page
}

it('offers no Add all for the skills written for a project that also holds a suite', async () => {
  const screen = await openProjectWith(
    [writtenSkill('deploy-check'), writtenSkill('lint-rules')],
    [{ name: 'house', path: '/repo/.claude/skills/house', count: 3 }]
  )
  const section = get(screen, 'section[class="skills-foreign"]')
  expect([...section.querySelectorAll('tr b')].map((name) => name.textContent)).toEqual(['house'])
  expect(screen.textContent).not.toContain(t('skills.adoptAll'))
  expect(document.querySelector('dialog[open]')).toBeNull()
})

it('shows no not managed section when a project holds only written skills', async () => {
  const screen = await openProjectWith([writtenSkill('deploy-check'), writtenSkill('lint-rules')])
  expect(screen.querySelector('.skills-foreign')).toBeNull()
  expect(screen.textContent).not.toContain(t('skills.adoptAll'))
})
