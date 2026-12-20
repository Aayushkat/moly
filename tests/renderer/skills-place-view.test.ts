// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import App from '../../src/renderer/src/App'
import { defaultState } from '../../src/main/store'
import { openSkillsPage, useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import {
  fixedIn,
  packHeat,
  packTick,
  placeBudget,
  placeRows,
  placeSkills,
  skillHeat,
  type PlaceWorld
} from '../../src/renderer/src/components/skills/places'
import { squarify } from '../../src/renderer/src/components/skills/treemap'
import { deletionRows } from '../../src/renderer/src/components/skills/pack-delete'
import { PackPanel } from '../../src/renderer/src/components/skills/PackPanel'
import {
  scopeKey,
  type AppState,
  type PackDeletionPlan,
  type PackSkill,
  type SkillPack,
  type SkillUsage,
  type SkillsScope,
  type SkillsSnapshot
} from '../../src/shared/types'
import {
  button,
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
  source = name
): SkillPack => ({ id, kind, name, source, skills, size: 2048, oldVersionsSize: 0 })

const [toolbox, devkit, single] = [
  pack(
    'plugin:toolbox@market',
    'plugin',
    'toolbox',
    [skill('brainstorming'), skill('debugging')],
    'toolbox@market'
  ),
  pack('suite:/base/claude/skills/devkit', 'suite', 'devkit', [
    skill('review', 30),
    skill('ship', 30)
  ]),
  pack('single', 'single', 'Single skills', [skill('alpha'), skill('beta')])
]
const packs = [toolbox, devkit, single]

const base: SkillsScope = {
  scope: { kind: 'base' },
  label: 'All spaces',
  targets: [
    {
      ...target('base:claude', 'claude', '/base/claude/skills', { alpha: 'current' }, [
        { name: 'beta', description: '', path: '/base/claude/skills/beta' }
      ]),
      suites: [{ name: 'devkit', path: '/base/claude/skills/devkit', count: 2 }]
    },
    target('base:codex', 'codex', '/base/agents/skills', { alpha: 'current' })
  ]
}
const shared: SkillsScope = {
  scope: { kind: 'space', spaceId: 'shared' },
  label: 'Shared',
  targets: [target('space:shared:grok', 'grok', '/home/shared/.agents/skills')]
}
const own: SkillsScope = {
  scope: { kind: 'space', spaceId: 'own' },
  label: 'Own',
  targets: [
    target('space:own:claude', 'claude', '/own/claude/skills', { alpha: 'current' }),
    target('space:own:codex', 'codex', '/own/codex/skills', { alpha: 'current' })
  ]
}
const repo: SkillsScope = {
  scope: { kind: 'project', projectId: 'repo' },
  label: 'repo',
  targets: [target('project:repo:claude', 'claude', '/repo/.claude/skills')]
}

const world: PlaceWorld = {
  scopes: [base, shared, own, repo],
  packs,
  skills: [
    {
      name: 'alpha',
      description: 'alpha skill',
      tags: [],
      source: { kind: 'adopted', path: '/a' },
      addedAt: '2026-11-14T00:00:00.000Z'
    },
    {
      name: 'review',
      description: 'review skill',
      tags: [],
      source: { kind: 'adopted', path: '/r' },
      addedAt: '2026-11-14T00:00:00.000Z'
    }
  ],
  spaces: [
    { id: 'shared', configMode: 'shared', plugins: { enabled: [], disabled: [] } },
    { id: 'own', configMode: 'own', plugins: { enabled: [], disabled: [] } }
  ],
  projects: [{ id: 'repo', spaceId: 'own' }],
  plugins: [{ id: 'toolbox@market', enabledInBase: true }],
  setPlugins: { own: [{ id: 'toolbox@market', enabledInBase: false }] }
}

const usage: SkillUsage = {
  skills: [
    { name: 'brainstorming', pack: 'toolbox', calls: 120, lastCall: '2026-10-30T10:00:00Z' },
    { name: 'alpha', calls: 3, lastCall: '2026-10-30T10:00:00Z' }
  ],
  days: Array.from({ length: 30 }, (_, index) => ({
    day: `2026-10-${String(index + 1).padStart(2, '0')}`,
    calls: index === 0 ? 1 : 0
  })),
  projects: []
}

it('lays packs out as blocks whose areas follow their values and fill the frame', () => {
  const blocks = squarify(
    [
      { item: 'a', value: 6 },
      { item: 'b', value: 3 },
      { item: 'c', value: 1 }
    ],
    100,
    50
  )
  expect(blocks.map(({ item }) => item)).toEqual(['a', 'b', 'c'])
  for (const { x, y, w, h } of blocks) {
    expect(x).toBeGreaterThanOrEqual(0)
    expect(y).toBeGreaterThanOrEqual(0)
    expect(x + w).toBeLessThanOrEqual(100 + 1e-9)
    expect(y + h).toBeLessThanOrEqual(50 + 1e-9)
  }
  expect(blocks.map(({ w, h }) => Math.round(w * h))).toEqual([3000, 1500, 500])
  expect(squarify([{ item: 'none', value: 0 }], 100, 50)).toEqual([])
})

it('splits a place’s token cost by pack, largest first, and marks packs nobody used', () => {
  const parts = placeBudget(world, placeSkills(world, base), usage)
  expect(parts.map((part) => [part.pack?.name ?? null, part.tokens, part.idle])).toEqual([
    ['devkit', 60, true],
    ['toolbox', 20, false],
    ['Single skills', 20, false]
  ])
})

it('colours a pack by the share of its skills used and a skill by its calls', () => {
  expect(packHeat(toolbox, usage)).toBe(3)
  expect(packHeat(devkit, usage)).toBe(0)
  expect(packHeat({ ...single, skills: [...single.skills, skill('c'), skill('d')] }, usage)).toBe(2)
  expect(
    packHeat(
      { ...single, skills: [...single.skills, ...'cdefghij'.split('').map((n) => skill(n))] },
      usage
    )
  ).toBe(1)
  expect([skillHeat(120), skillHeat(3), skillHeat(0)]).toEqual(['hot', 'warm', 'cold'])
})

const snapshot: SkillsSnapshot = {
  scopes: world.scopes,
  packs,
  packErrors: [],
  skills: world.skills,
  presets: [],
  skillFlows: []
}

function appState(): AppState {
  const state = defaultState()
  const [first] = state.spaces
  state.spaces = [
    { ...first, id: 'shared', name: 'Shared' },
    {
      ...first,
      id: 'own',
      name: 'Own',
      configMode: 'own',
      ownConfigDir: '/own',
      plugins: { enabled: [], disabled: ['toolbox@market'] }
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

const setPlaceSkills = vi.fn(async () => ({
  changed: 1,
  skipped: 0,
  kept: 0,
  failed: [],
  notes: [] as string[]
}))
const readSkills = vi.fn(async () => structuredClone(snapshot))
const cache = '/base/claude/plugins/cache/market/toolbox'
const planPackDeletion = vi.fn(async (): Promise<PackDeletionPlan> => ({
  items: [{ path: cache, size: 600_000_000, link: false }],
  size: 600_000_000,
  repositories: [],
  home: '/Users/me'
}))
const deletePack = vi.fn(async () => ({ id: 'trashed-1', size: 600_000_000 }))
const putBackPack = vi.fn(async (): Promise<string | null> => null)

beforeEach(() => {
  stubResizeObserver()
  stubScrollIntoView()
  setPlaceSkills.mockClear()
  readSkills.mockClear()
  deletePack.mockClear()
  putBackPack.mockClear()
  useMoly.setState(
    { ...useMoly.getInitialState(), state: appState(), settingsView: 'config' },
    true
  )
  mockMoly({
    getMemory: async () => null,
    readSkills,
    listPlugins: async (spaceId?: string) =>
      spaceId === undefined ? world.plugins : (world.setPlugins[spaceId] ?? []),
    readSkillUsageCache: async () => usage,
    refreshSkillUsage: async () => usage,
    listConfigScopes: async () => [],
    readConfig: async () => [],
    setPlaceSkills,
    planPackDeletion,
    deletePack,
    putBackPack
  })
})
afterEach(() => act(() => useMoly.setState(useMoly.getInitialState(), true)))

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

it('heads the page with the place, who gets it and what a new session starts with', async () => {
  const { page } = await openPlace(base)
  expect(get(page, 'h2').textContent).toBe('All spaces')
  expect(page.textContent).toContain(t('skills.whoBase'))
  expect(get(page, 'p[class="skills-lede"]').textContent).toBe(
    'A new session here starts with 6 skills — about 100 tokens.'
  )
  const { page: ownPage } = await openPlace(own)
  expect(ownPage.textContent).toContain(t('skills.whoSpace'))
  expect(get(ownPage, 'p[class="skills-lede"]').textContent).toBe(
    'A new session here starts with 1 skill — about 10 tokens.'
  )
})

it('says a following space gets its own set and a project adds to its space', async () => {
  expect((await openPlace(shared)).page.textContent).toContain(t('skills.whoFollows'))
  expect((await openPlace(repo)).page.textContent).toContain(
    t('skills.whoProject', { space: 'Own' })
  )
})

it('splits the budget bar by pack, dims unused packs and names the largest in a legend', async () => {
  const { page } = await openPlace(base)
  const parts = [...page.querySelectorAll<HTMLButtonElement>('.skills-stack > button')]
  const part = (name: string, tokens: number): string[] => [
    t('skills.budgetPart', { name, tokens }),
    String(tokens)
  ]
  expect(parts.map((part) => [part.getAttribute('aria-label'), part.style.flexGrow])).toEqual([
    part('devkit', 60),
    part('toolbox', 20),
    part('Single skills', 20)
  ])
  expect(parts.map((part) => part.classList.contains('is-idle'))).toEqual([true, false, false])
  expect(
    [...page.querySelectorAll('.skills-legend > span')].map((item) => item.textContent)
  ).toEqual(['devkit60%', 'toolbox20%', 'Single skills20%'])
  await click(parts[0])
  expect(get(page, 'h3').textContent).toBe('devkit')
})

it('opens on the pack map, opens a pack’s panel from a block and goes back to the map', async () => {
  const { page } = await openPlace(own)
  expect(button(page, t('skills.viewPacks')).getAttribute('aria-pressed')).toBe('true')
  expect(page.textContent).toContain(t('skills.mapHint'))
  const blocks = [...page.querySelectorAll<HTMLButtonElement>('.skills-map > button')]
  expect(blocks.map((block) => block.getAttribute('aria-label'))).toEqual([
    'devkit',
    'toolbox',
    'Single skills'
  ])
  expect(blocks.map((block) => block.className)).toEqual([
    'skills-block heat-0 is-off',
    'skills-block heat-3 is-off',
    'skills-block heat-3'
  ])
  expect(blocks[0].style.width).toBe('60%')
  await click(blocks[2])
  expect(page.querySelector('.skills-map')).toBeNull()
  expect(get(page, 'h3').textContent).toBe('Single skills')
  await click(button(page, t('skills.backToMap')))
  expect(page.querySelector('.skills-panel')).toBeNull()
  expect(page.querySelector('.skills-map')).not.toBeNull()
})

it('shows packs as tiles with a dot per skill coloured by use, and as a bare map', async () => {
  const { page } = await openPlace(own)
  await click(button(page, t('skills.viewTiles')))
  const tiles = [...page.querySelectorAll<HTMLElement>('.skills-tile')]
  expect(tiles.map((tile) => get(tile, 'b').textContent)).toEqual([
    'toolbox',
    'Single skills',
    'devkit'
  ])
  const dots = (tile: HTMLElement): string[] =>
    [...tile.querySelectorAll('.skills-dots i')].map((dot) => dot.className)
  expect(dots(tiles[0])).toEqual(['hot is-off', 'cold is-off'])
  expect(dots(tiles[1])).toEqual(['warm', 'cold is-off'])
  expect(tiles[1].textContent).toContain('1/2')
  expect(tiles[2].classList.contains('is-off')).toBe(true)
  await click(button(page, t('skills.viewMap')))
  expect(page.querySelectorAll('.skills-map > button')).toHaveLength(3)
  expect(page.textContent).not.toContain(t('skills.mapHint'))
  await click(button(page, 'toolbox'))
  expect(button(page, t('skills.viewPacks')).getAttribute('aria-pressed')).toBe('true')
  expect(get(page, 'h3').textContent).toBe('toolbox')
  await click(button(page, t('skills.viewTiles')))
  const { page: basePage } = await openPlace(base)
  expect(button(basePage, t('skills.viewPacks')).getAttribute('aria-pressed')).toBe('true')
  expect(basePage.querySelector('.skills-map')).not.toBeNull()
})

it('lists a pack’s skills with description, 30-day calls and a switch each', async () => {
  const { page } = await openPlace(own)
  await click(button(page, 'Single skills'))
  const rows = [...page.querySelectorAll<HTMLElement>('.skills-panel li')]
  expect(rows.map((row) => row.textContent)).toEqual([
    'alphaalpha skill3×',
    `${t('skills.fixedWord.unmanaged')}betabeta skill${t('skills.unused')}`
  ])
  const alpha = get(rows[0], 'button[role="switch"]')
  expect(alpha.getAttribute('aria-checked')).toBe('true')
  expect(rows[1].querySelector('button[role="switch"]')).toBeNull()
  expect(get(rows[1], 'span[class="skills-fixed"]').title).toBe(t('skills.foreign'))
  await click(alpha)
  expect(setPlaceSkills).toHaveBeenCalledWith(
    { kind: 'space', spaceId: 'own' },
    ['alpha'],
    null,
    false
  )
  expect(get(page, 'p[role="status"]').textContent).toBe(
    t('skills.offIn', { name: 'alpha', place: 'Own' })
  )
})

it('ticks a pack on or off in the selected place for every agent, plugins per space', async () => {
  const { nav, page } = await openPlace(own)
  const check = (name: string): HTMLButtonElement =>
    get(nav, `button[role="checkbox"][aria-label="${name}"]`)
  await click(check('devkit'))
  expect(setPlaceSkills).toHaveBeenLastCalledWith(
    { kind: 'space', spaceId: 'own' },
    ['review'],
    null,
    true
  )
  expect(get(page, 'p[role="status"]').textContent).toBe(
    t('skills.onIn', { name: 'devkit', place: 'Own' })
  )
  expect(readSkills).toHaveBeenCalledTimes(2)
  await click(check('Single skills'))
  expect(setPlaceSkills).toHaveBeenLastCalledWith(
    { kind: 'space', spaceId: 'own' },
    ['alpha'],
    null,
    false
  )
  await click(check('toolbox'))
  expect(setPlaceSkills).toHaveBeenLastCalledWith(
    { kind: 'space', spaceId: 'own' },
    [],
    'toolbox@market',
    true
  )
  await click(get(nav, 'button[aria-label="All spaces"]'))
  expect(check('toolbox').disabled).toBe(true)
  expect(check('toolbox').title).toBe(t('skills.pluginPerSpace'))
})

it('reports skipped skills and a failed switch', async () => {
  setPlaceSkills.mockResolvedValueOnce({ changed: 0, skipped: 2, kept: 0, failed: [], notes: [] })
  const { nav, page } = await openPlace(base)
  await click(get(nav, 'button[role="checkbox"][aria-label="devkit"]'))
  expect(get(page, 'p[role="status"]').textContent).toContain('2 skipped (not managed)')
  setPlaceSkills.mockRejectedValueOnce(new Error('No dedicated account'))
  await click(get(nav, 'button[role="checkbox"][aria-label="devkit"]'))
  expect(get(page, 'div[role="alert"]').textContent).toContain('No dedicated account')
})

it('shows the notes about entries skipped while the own set was created', async () => {
  setPlaceSkills.mockResolvedValueOnce({
    changed: 1,
    skipped: 0,
    kept: 0,
    failed: [],
    notes: ['Skipped claude/skills/loop: a link in a loop']
  })
  const { nav, page } = await openPlace(base)
  await click(get(nav, 'button[role="checkbox"][aria-label="devkit"]'))
  expect(get(page, 'p[role="status"]').textContent).toContain('Skipped claude/skills/loop')
})

it('leaves what a project gets from its space and skills Moly does not manage as they are', async () => {
  const { nav, page } = await openPlace(repo)
  const check = (name: string): HTMLButtonElement =>
    get(nav, `button[role="checkbox"][aria-label="${name}"]`)
  expect(check('Single skills').disabled).toBe(true)
  expect(check('Single skills').title).toBe(t('skills.fromSpace'))
  await click(check('devkit'))
  expect(setPlaceSkills).toHaveBeenLastCalledWith(
    { kind: 'project', projectId: 'repo' },
    ['review'],
    null,
    true
  )
  await click(button(page, 'Single skills'))
  expect(
    [...page.querySelectorAll<HTMLElement>('.skills-panel li .skills-fixed')].map((word) => [
      word.textContent,
      word.title
    ])
  ).toEqual([
    [t('skills.fixedWord.space'), t('skills.fromSpace')],
    [t('skills.fixedWord.unmanaged'), t('skills.foreign')]
  ])
  const ownRow = placeRows(world).find((row) => row.key === scopeKey(own.scope))
  const unmanaged = pack('suite:/own/x', 'suite', 'x', [skill('ship')])
  expect(ownRow && packTick(ownRow, unmanaged, fixedIn(world, own))).toEqual({
    fixed: 'unmanaged'
  })
})

const dialog = (): HTMLDialogElement => get(document.body, 'dialog')
const putBackBar = (): HTMLElement | null => document.querySelector('.skills-putback')

it('deletes a pack from everywhere after one confirmation that says what goes, and puts it back', async () => {
  const { page } = await openPlace(base)
  await click(button(page, 'toolbox'))
  await click(button(page, t('skills.deletePack')))
  const ask = dialog()
  expect(get(ask, 'h2').textContent).toBe(t('skills.deleteTitle', { pack: 'toolbox' }))
  expect(ask.textContent).toContain(t('skills.deleteHow.plugin', { pack: 'toolbox' }))
  expect(ask.textContent).toContain(t('skills.deleteEffect.many', { count: 2 }))
  expect(ask.textContent).toContain(`${cache}600 MB`)
  expect(ask.textContent).toContain(
    t('skills.deleteUsed.one', { count: 1, names: 'brainstorming' })
  )
  expect(ask.querySelector('input')).toBeNull()
  expect([...ask.querySelectorAll('footer button')].map((one) => one.textContent)).toEqual([
    t('common.cancel'),
    t('skills.deleteDo', { size: '600 MB' })
  ])
  const reads = readSkills.mock.calls.length
  await click(button(ask, t('skills.deleteDo', { size: '600 MB' })))
  expect(deletePack).toHaveBeenCalledWith({
    kind: 'plugin',
    source: 'toolbox@market',
    skills: [
      { name: 'brainstorming', path: '/skills/brainstorming' },
      { name: 'debugging', path: '/skills/debugging' }
    ]
  })
  expect(readSkills.mock.calls.length).toBeGreaterThan(reads)
  expect(document.querySelector('dialog')).toBeNull()
  const bar = putBackBar()
  expect(bar?.textContent).toContain(t('skills.inTrash', { pack: 'toolbox', size: '600 MB' }))
  await click(button(bar ?? document.body, t('skills.putBack')))
  expect(putBackPack).toHaveBeenCalledWith('trashed-1')
  expect(putBackBar()).toBeNull()
})

it('shows what Put back skipped', async () => {
  putBackPack.mockResolvedValueOnce(t('skills.putBackSkipped', { projects: 'Shop' }))
  const { page } = await openPlace(base)
  await click(button(page, 'toolbox'))
  await click(button(page, t('skills.deletePack')))
  await click(button(dialog(), t('skills.deleteDo', { size: '600 MB' })))
  await click(button(putBackBar() ?? document.body, t('skills.putBack')))
  expect(putBackBar()).toBeNull()
  expect(document.body.textContent).toContain(t('skills.putBackSkipped', { projects: 'Shop' }))
})

it('keeps the pack when the confirmation is cancelled, and hides Put back once dismissed', async () => {
  const { page } = await openPlace(base)
  await click(button(page, 'toolbox'))
  await click(button(page, t('skills.deletePack')))
  await click(button(dialog(), t('common.cancel')))
  expect(deletePack).not.toHaveBeenCalled()
  await click(button(page, t('skills.deletePack')))
  await click(button(dialog(), t('skills.deleteDo', { size: '600 MB' })))
  await click(button(putBackBar() ?? document.body, t('common.dismiss')))
  expect(putBackBar()).toBeNull()
  expect(putBackPack).not.toHaveBeenCalled()
})

it('lists what goes by folder, links together, from the home folder, and the repositories that need a commit', () => {
  const plan: PackDeletionPlan = {
    items: [
      { path: '/base/claude/skills/kit-a', size: 0, link: true },
      { path: '/base/claude/skills/kit-b', size: 0, link: true },
      { path: '/base/agents/skills/kit-a', size: 1_500_000, link: false },
      { path: '/base/agents/skills/kit-b', size: 500_000, link: false },
      { path: '/repo/.claude/skills/kit-a', size: 2000, link: false }
    ],
    size: 2_002_000,
    repositories: ['repo'],
    home: '/base'
  }
  expect(deletionRows(plan, 'mac')).toEqual([
    {
      label: t('skills.deleteLinks.many', { dir: '~/claude/skills', count: 2 }),
      detail: t('skills.deleteNoSpace'),
      repository: false
    },
    {
      label: t('skills.deleteFolders.many', { dir: '~/agents/skills', count: 2 }),
      detail: '2.0 MB',
      repository: false
    },
    { label: '/repo/.claude/skills/kit-a', detail: '2 KB', repository: false },
    {
      label: t('skills.deleteRepository', { project: 'repo' }),
      detail: t('skills.deleteCommit'),
      repository: true
    }
  ])
})

it('groups Windows paths by their folder and shows them from the home folder as ~\\', () => {
  const plan: PackDeletionPlan = {
    items: [
      { path: 'C:\\Users\\Ann\\.agents\\skills\\kit-a', size: 1_000_000, link: false },
      { path: 'C:\\Users\\Ann\\.agents\\skills\\kit-b', size: 1_000_000, link: false }
    ],
    size: 2_000_000,
    repositories: [],
    home: 'C:\\Users\\Ann'
  }
  expect(deletionRows(plan, 'windows')).toEqual([
    {
      label: t('skills.deleteFolders.many', { dir: '~\\.agents\\skills', count: 2 }),
      detail: '2.0 MB',
      repository: false
    }
  ])
})

it('offers no Delete for a pack Claude syncs', async () => {
  const synced: SkillPack = { ...single, id: 'synced', kind: 'synced', name: 'Synced' }
  const askDelete = vi.fn()
  const panel = (shown: SkillPack): HTMLElement =>
    render(
      createElement(PackPanel, {
        pack: shown,
        color: 'red',
        on: new Set<string>(),
        fixed: () => null,
        busy: false,
        usage: null,
        switchSkill: () => {},
        askDelete,
        back: () => {}
      })
    ).container
  expect(panel(synced).textContent).not.toContain(t('skills.deletePack'))
  await click(button(panel(single), t('skills.deletePack')))
  expect(askDelete).toHaveBeenCalled()
})
