// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { OverviewView } from '../../src/renderer/src/components/skills/OverviewView'
import {
  overviewModel,
  type OverviewModel
} from '../../src/renderer/src/components/skills/overview'
import {
  placeRows,
  placeSkills,
  type PlaceWorld
} from '../../src/renderer/src/components/skills/places'
import { tidySuggestions } from '../../src/renderer/src/components/skills/tidy'
import { describeSuggestion } from '../../src/renderer/src/components/skills/tidy-text'
import { useMoly } from '../../src/renderer/src/store'
import {
  scopeKey,
  type PackSkill,
  type SkillPack,
  type SkillUsage,
  type SkillsScope
} from '../../src/shared/types'
import { button, click, flush, get, mockMoly, render } from '../fixtures/dom'
import { target } from '../fixtures/skills'

const NOW = new Date('2026-11-16T12:00:00Z')
const DAY = 86_400_000
const daysAgo = (days: number): string => new Date(NOW.getTime() - days * DAY).toISOString()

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
  extra: Partial<SkillPack> = {}
): SkillPack => ({
  id,
  kind,
  name,
  source: name,
  skills,
  size: 2048,
  oldVersionsSize: 0,
  installedAt: NOW.getTime() - 400 * DAY,
  ...extra
})

const toolbox = pack(
  'plugin:sp@m',
  'plugin',
  'toolbox',
  [skill('brainstorming'), skill('debugging')],
  { source: 'sp@m' }
)
const devkit = pack('suite:/devkit', 'suite', 'devkit', [skill('review', 30), skill('ship', 30)])
const single = pack('single', 'single', 'Single skills', [skill('alpha'), skill('beta')])
const fresh = pack('fresh', 'skillssh', 'fresh-pack', [skill('fresh-one')], {
  installedAt: NOW.getTime() - 5 * DAY
})
const codexOnly = pack('codex', 'skillssh', 'codex-pack', [skill('cx')])
const packs = [toolbox, devkit, single, fresh, codexOnly]

const base: SkillsScope = {
  scope: { kind: 'base' },
  label: 'All spaces',
  targets: [
    {
      ...target('base:claude', 'claude', '/base/claude/skills', {
        alpha: 'current',
        'fresh-one': 'current'
      }),
      suites: [{ name: 'devkit', path: '/devkit', count: 2 }]
    },
    target('base:codex', 'codex', '/base/agents/skills', { cx: 'current' })
  ]
}
const own: SkillsScope = {
  scope: { kind: 'space', spaceId: 'own' },
  label: 'Own',
  targets: [target('space:own:claude', 'claude', '/own/claude/skills', { alpha: 'current' })]
}
const world: PlaceWorld = {
  scopes: [base, own],
  packs,
  skills: [],
  spaces: [{ id: 'own', configMode: 'own', plugins: { enabled: [], disabled: [] } }],
  projects: [],
  plugins: [{ id: 'sp@m', enabledInBase: true }],
  setPlugins: { own: [{ id: 'sp@m', enabledInBase: true }] }
}
const rows = placeRows(world)

const days = (first: number): SkillUsage['days'] =>
  Array.from({ length: 30 }, (_, index) => ({
    day: `d${index}`,
    calls: index >= first ? 2 : 0
  }))
const usage: SkillUsage = {
  skills: [
    { name: 'brainstorming', pack: 'toolbox', calls: 100, lastCall: daysAgo(1) },
    { name: 'brainstorming', calls: 20, lastCall: daysAgo(2) },
    { name: 'alpha', calls: 3, lastCall: daysAgo(12) }
  ],
  days: days(10),
  projects: []
}
const model = (use: SkillUsage | null = usage): OverviewModel =>
  overviewModel(world, rows, use, NOW)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterEach(() => {
  vi.useRealTimers()
  useMoly.setState({ skillsPage: 'overview' })
})

it('counts used skills out of every installed skill', () => {
  expect(model()).toMatchObject({ used: 2, total: 8 })
})

it('lists the ten most used names once each, most calls first', () => {
  const many: SkillUsage = {
    ...usage,
    skills: Array.from({ length: 12 }, (_, index) => ({
      name: `skill-${index}`,
      calls: index + 1,
      lastCall: daysAgo(1)
    }))
  }
  expect(model(many).top.map(({ name }) => name)).toEqual(
    Array.from({ length: 10 }, (_, index) => `skill-${11 - index}`)
  )
  expect(model().top.map(({ name, calls }) => [name, calls])).toEqual([
    ['brainstorming', 120],
    ['alpha', 3]
  ])
})

it('calls a skill fading when it was used but not in the last 7 days', () => {
  expect(model().fading.map(({ name }) => name)).toEqual(['alpha'])
})

it('lists packs without calls as never used, leaving out new packs and packs on for Codex', () => {
  expect(model().never.map(({ name }) => name)).toEqual(['devkit'])
})

it('leaves out packs on for Grok too, since its runs are not counted', () => {
  const grokWorld: PlaceWorld = {
    ...world,
    scopes: [
      {
        ...base,
        targets: [
          ...base.targets,
          target('base:grok', 'grok', '/base/.agents/skills', { review: 'current' })
        ]
      }
    ]
  }
  const never = overviewModel(grokWorld, placeRows(grokWorld), usage, NOW).never
  expect(never.map(({ name }) => name)).toEqual([])
})

it('keeps a pack with an unknown install date in the never used list', () => {
  const unknown = { ...devkit, installedAt: undefined }
  const unknownWorld = { ...world, packs: [unknown] }
  expect(overviewModel(unknownWorld, placeRows(unknownWorld), usage, NOW).never).toEqual([unknown])
})

it('says it is still learning with under 7 days of history', () => {
  expect(model().learning).toBe(false)
  expect(model({ ...usage, days: days(25) }).learning).toBe(true)
  expect(model(null).learning).toBe(true)
})

const refresh = async (): Promise<void> => {}

function view(use: SkillUsage | null = usage): ReturnType<typeof render> {
  const suggestions = tidySuggestions(world, placeSkills(world, base), use, new Date())
  return render(createElement(OverviewView, { world, rows, usage: use, suggestions, refresh }))
}

it('opens with the lead line and says runs are counted from Claude history only', () => {
  const { container } = view()
  const lead = container.querySelector('.skills-overview-lede')?.textContent
  expect(lead).toContain('Agents used 2 of 8 installed skills in the last 30 days.')
  expect(lead).toContain('Every new session still reads all 7 skills on in All spaces')
  expect(container.textContent).toContain('Runs are counted from Claude history only.')
})

it('draws one bar per day of the last 30', () => {
  const { container } = view()
  expect(container.querySelectorAll('.skills-bar')).toHaveLength(30)
})

it('shows the first four suggestions from Tidy up and links to it', () => {
  const idle = Array.from({ length: 6 }, (_, index) =>
    pack(`idle-${index}`, 'single', `idle-${index}`, [skill(`idle-skill-${index}`)])
  )
  const claude = target(
    'base:claude',
    'claude',
    '/base/claude/skills',
    Object.fromEntries(idle.map(({ skills }) => [skills[0].name, 'current' as const]))
  )
  const crowded: PlaceWorld = { ...world, scopes: [{ ...base, targets: [claude] }], packs: idle }
  const suggestions = tidySuggestions(
    crowded,
    placeSkills(crowded, crowded.scopes[0]),
    usage,
    new Date()
  )
  const { container } = render(
    createElement(OverviewView, {
      world: crowded,
      rows: placeRows(crowded),
      usage,
      suggestions,
      refresh
    })
  )
  const titles = [...container.querySelectorAll('.skills-overview-suggest b')].map(
    (title) => title.textContent
  )
  expect(suggestions.length).toBeGreaterThan(4)
  expect(titles).toEqual(suggestions.slice(0, 4).map((one) => describeSuggestion(one).title))
  click(
    container.querySelector<HTMLButtonElement>('button.skills-overview-link') as HTMLButtonElement
  )
  expect(useMoly.getState().skillsPage).toBe('tidy')
})

it('shows what each place costs per session and opens the place', () => {
  const { container } = view()
  const places = [...container.querySelectorAll('.skills-overview-place')]
  expect(places.map((place) => place.querySelector('.skills-place-label')?.textContent)).toEqual([
    'All spaces',
    'Own'
  ])
  click(places[1] as HTMLElement)
  expect(useMoly.getState().skillsPage).toBe(rows[1].key)
})

it('renders the panels and says it is still learning with little history', () => {
  const { container } = view({ ...usage, days: days(25) })
  const titles = [...container.querySelectorAll('h3')].map((title) => title.textContent)
  expect(titles).toEqual([
    'Skill calls per day',
    'Moly suggests',
    'Most used',
    'Fading',
    'Never used',
    'Each place, per session'
  ])
  expect(container.textContent).toContain('Still learning')
  expect(container.textContent).toContain('brainstorming')
})

it('does not claim every pack was used when nothing is installed', () => {
  const empty: PlaceWorld = { ...world, packs: [] }
  const { container } = render(
    createElement(OverviewView, {
      world: empty,
      rows: placeRows(empty),
      usage: null,
      suggestions: [],
      refresh
    })
  )
  expect(container.querySelector('.skills-overview-lede')?.textContent).toBe(
    'No skills installed yet.'
  )
  expect(container.textContent).not.toContain('Every pack has been used.')
})

function withForeign(count: number): PlaceWorld {
  const found = Array.from({ length: count }, (_, index) => ({
    name: `out-${index}`,
    description: 'Outside',
    path: `/base/claude/skills/out-${index}`,
    key: `out-${index}`,
    hash: `h${index}`
  }))
  return {
    ...world,
    scopes: [{ ...base, targets: [{ ...base.targets[0], foreign: found }, base.targets[1]] }, own]
  }
}
const viewForeign = (found: PlaceWorld): ReturnType<typeof render> =>
  render(
    createElement(OverviewView, {
      world: found,
      rows: placeRows(found),
      usage: null,
      suggestions: [],
      refresh
    })
  )

it('names the one new skill and offers Add to Moly and Later', () => {
  localStorage.clear()
  const text = get(
    viewForeign(withForeign(1)).container,
    'div[class="skills-note skills-note-info"]'
  ).textContent
  expect(text).toBe('Found a new skill: out-0Add to MolyLater')
})

it('counts several new skills with a See them link and no explanation line', () => {
  localStorage.clear()
  const banner = get(
    viewForeign(withForeign(3)).container,
    'div[class="skills-note skills-note-info"]'
  )
  expect(banner.textContent).toBe('Found 3 new skillsSee themAdd allLater')
})

it('opens the New skills section of the All spaces page from See them', async () => {
  localStorage.clear()
  const { container } = viewForeign(withForeign(3))
  await click(button(container, 'See them'))
  expect(useMoly.getState().skillsPage).toBe(scopeKey({ kind: 'base' }))
  expect(useMoly.getState().skillsSection).toBe('new-skills')
  useMoly.setState({ skillsSection: null })
})

it('hides the banner on Later until the count grows', async () => {
  localStorage.clear()
  const first = viewForeign(withForeign(3))
  await click(button(first.container, 'Later'))
  expect(first.container.querySelector('.skills-note-info')).toBeNull()
  first.unmount()
  expect(viewForeign(withForeign(3)).container.querySelector('.skills-note-info')).toBeNull()
  expect(viewForeign(withForeign(4)).container.textContent).toContain('Found 4 new skills')
  localStorage.clear()
})

it('manages all from the banner with the same confirmation and run', async () => {
  localStorage.clear()
  const adoptSkill = vi.fn(async (_id: string, key: string) => ({
    kind: 'adopted' as const,
    name: key,
    placements: [`/base/claude/skills/${key}`],
    different: [],
    skipped: [],
    failed: []
  }))
  mockMoly({ adoptSkill })
  const { container } = viewForeign(withForeign(2))
  await click(button(container, 'Add all'))
  expect(get(container, 'dialog').textContent).toContain('Add 2 skills to the library?')
  await click(button(container, 'Add 2'))
  await flush()
  expect(adoptSkill.mock.calls).toEqual([
    ['base:claude', 'out-0'],
    ['base:claude', 'out-1']
  ])
  expect(get(container, 'dialog').textContent).toContain('Added 2 skills')
})

const adopted = (name: string): Awaited<ReturnType<Window['moly']['adoptSkill']>> => ({
  kind: 'adopted',
  name,
  placements: [`/base/claude/skills/${name}`],
  different: [],
  skipped: [],
  failed: []
})

it('shows n of N while adding, stops after the current skill and lists what was left', async () => {
  localStorage.clear()
  const first = Promise.withResolvers<Awaited<ReturnType<Window['moly']['adoptSkill']>>>()
  const adoptSkill = vi.fn(async (_id: string, key: string) =>
    key === 'out-0' ? first.promise : adopted(key)
  )
  mockMoly({ adoptSkill })
  const { container } = viewForeign(withForeign(3))
  await click(button(container, 'Add all'))
  await click(button(container, 'Add 3'))
  expect(get(container, 'h2[id="adopt-all-title"]').textContent).toBe('Adding 1 of 3')
  await click(button(get(container, 'dialog'), 'Cancel'))
  expect(get(container, 'h2[id="adopt-all-title"]').textContent).toBe(
    'Stopping after the current skill'
  )
  first.resolve(adopted('out-0'))
  await flush()
  const text = get(container, 'dialog').textContent
  expect(text).toContain('Added 1 skill')
  expect(text).toContain('Stopped: 2 skills not added')
  expect(adoptSkill).toHaveBeenCalledTimes(1)
  localStorage.clear()
})

it('lists skipped by reason and failed with the message in the result', async () => {
  localStorage.clear()
  const adoptSkill = vi.fn(async (_id: string, key: string) => {
    if (key === 'out-0')
      return {
        ...adopted(key),
        placements: [],
        failed: [{ path: '/p', message: 'Folder changed' }]
      }
    if (key === 'out-1') return { kind: 'exists' as const, name: key }
    return adopted(key)
  })
  mockMoly({ adoptSkill })
  const { container } = viewForeign(withForeign(3))
  await click(button(container, 'Add all'))
  await click(button(container, 'Add 3'))
  await flush()
  const text = get(container, 'dialog').textContent
  expect(text).toContain('Added 1 skill')
  expect(text).toContain('out-2')
  expect(text).toContain('1 already in the library · out-1')
  expect(text).toContain('out-0 · Folder changed')
  localStorage.clear()
})

it('counts only skills that can be added in the banner', () => {
  localStorage.clear()
  const found = withForeign(2)
  found.scopes[0].targets[0].foreign.push({
    name: 'ext',
    description: 'Linked',
    path: '/base/claude/skills/ext',
    link: '/elsewhere/ext'
  })
  expect(viewForeign(found).container.textContent).toContain('Found 2 new skills')
  localStorage.clear()
})
