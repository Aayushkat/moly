// @vitest-environment jsdom
import { createElement, useState, type ReactElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TidyView } from '../../src/renderer/src/components/skills/TidyView'
import {
  placeRows,
  placeSkills,
  type PlaceWorld
} from '../../src/renderer/src/components/skills/places'
import {
  offEverywhere,
  sameNames,
  splitKept,
  tidyCards,
  tidyProgress,
  tidySuggestions
} from '../../src/renderer/src/components/skills/tidy'
import { unknownUseText } from '../../src/renderer/src/components/skills/tidy-text'
import { TidyPackCard } from '../../src/renderer/src/components/skills/TidyPackCard'
import { plural, t } from '../../src/renderer/src/strings/t'
import type {
  KeptPack,
  LibrarySkill,
  PackSkill,
  PlaceSkillsResult,
  SkillPack,
  SkillUsage,
  SkillsScope,
  TargetScope,
  TidyKept
} from '../../src/shared/types'
import { button, change, click, flush, get, mockMoly, render } from '../fixtures/dom'
import { target } from '../fixtures/skills'

const NOW = new Date('2026-11-16T12:00:00Z')
const DAY = 86_400_000
const OLD = NOW.getTime() - 400 * DAY

const skill = (name: string, estimatedTokens = 10, installedAt = OLD): PackSkill => ({
  name,
  description: `${name} skill`,
  path: `/home/.claude/skills/${name}`,
  size: 1024,
  estimatedTokens,
  installedAt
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
  size: 3_000_000,
  oldVersionsSize: 0,
  installedAt: OLD,
  ...extra
})

const mem = pack(
  'plugin:mem@m',
  'plugin',
  'mem',
  [skill('recall'), skill('review'), skill('store')],
  {
    source: 'mem@m',
    oldVersionsSize: 1_600_000_000
  }
)
const idle = pack('family:idle', 'family', 'idle', [skill('idle-a'), skill('idle-b')])
const kit = pack('skillssh:kit', 'skillssh', 'owner/kit', [
  skill('kit-a', 30),
  skill('kit-b', 30),
  skill('kit-c', 30),
  skill('kit-d', 30, NOW.getTime() - 3 * DAY)
])
const single = pack('single', 'single', 'Single skills', [skill('review')])
const fresh = pack('skillssh:fresh', 'skillssh', 'owner/fresh', [skill('fresh-one')], {
  installedAt: NOW.getTime() - 5 * DAY
})
const codex = pack('skillssh:codex', 'skillssh', 'owner/codex', [skill('cx')])
const packs = [mem, idle, kit, single, fresh, codex]

const library = [
  'idle-a',
  'idle-b',
  'kit-a',
  'kit-b',
  'kit-c',
  'kit-d',
  'review',
  'fresh-one',
  'cx'
]
const base: SkillsScope = {
  scope: { kind: 'base' },
  label: 'All spaces',
  targets: [
    target(
      'base:claude',
      'claude',
      '/home/.claude/skills',
      Object.fromEntries(
        library.filter((name) => name !== 'cx').map((name) => [name, 'current' as const])
      )
    ),
    target('base:codex', 'codex', '/home/.agents/skills', { cx: 'current' })
  ]
}
const own: SkillsScope = {
  scope: { kind: 'space', spaceId: 'own' },
  label: 'Own',
  targets: [target('space:own:claude', 'claude', '/own/claude/skills', { 'idle-a': 'current' })]
}
const world: PlaceWorld = {
  scopes: [base, own],
  packs,
  skills: library.map((name): LibrarySkill => ({
    name,
    description: '',
    tags: [],
    source: { kind: 'folder', path: '/s' },
    addedAt: '2026-11-14T00:00:00.000Z'
  })),
  spaces: [{ id: 'own', configMode: 'own', plugins: { enabled: [], disabled: [] } }],
  projects: [],
  plugins: [{ id: 'mem@m', enabledInBase: true }],
  setPlugins: { own: [] }
}
const rows = placeRows(world)
const days = (first: number): SkillUsage['days'] =>
  Array.from({ length: 30 }, (_, index) => ({ day: `d${index}`, calls: index >= first ? 2 : 0 }))
const lastCall = new Date(NOW.getTime() - DAY).toISOString()
const usage: SkillUsage = {
  skills: [
    { name: 'recall', pack: 'mem', calls: 5, lastCall },
    { name: 'store', pack: 'mem', calls: 2, lastCall },
    { name: 'kit-a', calls: 3, lastCall },
    { name: 'review', calls: 4, lastCall },
    { name: 'review', pack: 'mem', calls: 1, lastCall }
  ],
  days: days(0),
  projects: []
}
const done: PlaceSkillsResult = { changed: 1, skipped: 0, kept: 0, failed: [], notes: [] }
const onInBase = placeSkills(world, base)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterEach(() => {
  vi.useRealTimers()
})

async function view(
  use: SkillUsage | null = usage,
  gone: ReadonlySet<string> = new Set(),
  kept: TidyKept = {},
  place: PlaceWorld = world
): Promise<{
  container: HTMLElement
  api: Record<string, ReturnType<typeof vi.fn>>
  refresh: ReturnType<typeof vi.fn>
  askDelete: ReturnType<typeof vi.fn>
  switchIn: typeof switchIn
}> {
  let saved = kept
  let shown = place
  // A plugin switched in a space shows in the world the next refresh reads, as in the app.
  const switchIn = async (
    scope: TargetScope,
    _names: string[],
    plugin: string | null,
    on: boolean
  ): Promise<PlaceSkillsResult> => {
    if (scope.kind === 'space' && plugin !== null)
      shown = withSpacePlugin(shown, scope.spaceId, plugin, on)
    return done
  }
  const api = {
    setPlaceSkills: vi.fn(switchIn),
    freeOldPluginVersions: vi.fn(async () => 2),
    renameSkillCopy: vi.fn(async () => ({
      path: '/home/.claude/skills/review-single',
      name: 'review',
      folder: 'review'
    })),
    undoSkillRename: vi.fn(async () => undefined),
    readTidyKept: vi.fn(async () => saved),
    keepTidyPack: vi.fn(async (placeKey: string, packId: string, skills: string[]) => {
      saved = {
        ...saved,
        [placeKey]: { ...saved[placeKey], [packId]: { keptAt: Date.now(), skills } }
      }
      return saved
    }),
    forgetTidyPack: vi.fn(async (placeKey: string, packId: string) => {
      const packs = { ...saved[placeKey] }
      delete packs[packId]
      saved = { ...saved, [placeKey]: packs }
      return saved
    })
  }
  mockMoly(api)
  const askDelete = vi.fn()
  let show: (next: PlaceWorld) => void = () => {}
  const refresh = vi.fn(async () => show(shown))
  function Screen(): ReactElement {
    const [current, setCurrent] = useState(place)
    show = setCurrent
    return createElement(TidyView, {
      world: current,
      rows: placeRows(current),
      usage: use,
      refresh,
      gone,
      askDelete
    })
  }
  const { container } = render(createElement(Screen))
  await flush()
  return { container, api, refresh, askDelete, switchIn }
}

const lane = (container: HTMLElement, name: string): HTMLElement =>
  get(container, `section[aria-label="${name}"]`)
const cardsIn = (section: HTMLElement): string[] =>
  [...section.querySelectorAll('article')].map((card) => card.getAttribute('aria-label') ?? '')
const card = (container: HTMLElement, name: string): HTMLElement =>
  get(container, `article[aria-label="${name}"]`)
const kept = (container: HTMLElement): string[] =>
  [...container.querySelectorAll('details li')].map((row) => row.getAttribute('aria-label') ?? '')

it('turns off packs unused in 30 days, trims half-used ones and keeps the rest, most tokens saved first', () => {
  const cards = tidyCards(world, onInBase, usage, NOW)
  expect(cards.map(({ pack, lane }) => [pack.name, lane])).toEqual([
    ['owner/kit', 'trim'],
    ['idle', 'off'],
    ['mem', 'keep'],
    ['Single skills', 'keep'],
    ['owner/fresh', 'keep'],
    ['owner/codex', 'keep']
  ])
  expect(cards[0]).toMatchObject({ trimmed: ['kit-b', 'kit-c'], saved: 60, tokens: 120 })
  expect(cards[1]).toMatchObject({ saved: 20, tokens: 20 })
})

it('counts only Trim and Turn off cards toward the progress, full when none need a decision', () => {
  const cards = tidyCards(world, onInBase, usage, NOW)
  const off = cards.find(({ lane }) => lane === 'off')
  expect(tidyProgress(cards, () => false)).toEqual({ decided: 0, count: 2, share: 0 })
  expect(tidyProgress(cards, (card) => card === off || card.lane === 'keep')).toEqual({
    decided: 1,
    count: 2,
    share: 0.5
  })
  const keep = cards.filter(({ lane }) => lane === 'keep')
  expect(tidyProgress(keep, () => false)).toEqual({ decided: 0, count: 0, share: 1 })
})

it('keeps a kept pack off the board for under 30 days while it gains no skill name, a renamed one included', () => {
  const cards = tidyCards(world, onInBase, usage, NOW)
  const record = (days: number, skills: string[]): KeptPack => ({
    keptAt: NOW.getTime() - days * DAY,
    skills
  })
  const keptNames = (records: Record<string, KeptPack>): string[] =>
    splitKept(cards, records, NOW).kept.map(({ pack }) => pack.name)
  const all = ['idle-a', 'idle-b']
  expect(keptNames({ [idle.id]: record(29, all) })).toEqual(['idle'])
  expect(keptNames({ [idle.id]: record(30, all) })).toEqual([])
  expect(keptNames({ [idle.id]: record(1, ['idle-a']) })).toEqual([])
  expect(keptNames({ [idle.id]: record(1, ['idle-a', 'idle-old']) })).toEqual([])
  expect(keptNames({ [idle.id]: record(1, [...all, 'idle-gone']) })).toEqual(['idle'])
  expect(keptNames({ 'family:gone': record(1, ['x']) })).toEqual([])
  const split = splitKept(cards, { [idle.id]: record(1, all) }, NOW)
  expect(split.board.map(({ pack }) => pack.name)).not.toContain('idle')
  expect(
    tidyProgress([...split.board, ...split.kept], (card) => split.kept.includes(card))
  ).toEqual({ decided: 1, count: 2, share: 0.5 })
  expect(splitKept(cards, {}, NOW).board).toEqual(cards)
})

it('keeps a pack installed under 30 days ago as New and never turns it off', () => {
  const cards = tidyCards(world, onInBase, usage, NOW)
  expect(cards.find(({ pack }) => pack === fresh)).toMatchObject({
    lane: 'keep',
    mark: 'new',
    saved: 0
  })
  expect(
    tidySuggestions(world, onInBase, usage, NOW).some(
      (one) => one.kind !== 'clash' && one.pack === fresh
    )
  ).toBe(false)
})

it('gives no advice on a pack on for Codex, whose runs are not counted', async () => {
  const cards = tidyCards(world, onInBase, usage, NOW)
  expect(cards.find(({ pack }) => pack === codex)).toMatchObject({
    lane: 'keep',
    mark: 'unknown',
    uncounted: ['codex']
  })
  const { container } = await view()
  expect(card(container, 'owner/codex').textContent).toContain(
    "Use unknown — Codex runs aren't counted yet"
  )
  expect(unknownUseText(['codex', 'grok'])).toBe(
    "Use unknown — Codex and Grok runs aren't counted yet"
  )
  expect(cardsIn(lane(container, 'Keep'))).toContain('owner/codex')
})

it('says there is not enough history yet with under 7 days and suggests nothing', async () => {
  const short = { ...usage, days: days(24) }
  expect(tidySuggestions(world, onInBase, short, NOW)).toEqual([])
  const { container } = await view(short)
  expect(container.textContent).toContain(t('skills.tidyLearning'))
  expect(container.querySelectorAll('article')).toHaveLength(0)
})

it('shows each card with its used skills, cost, waste and one suggested decision', async () => {
  const { container } = await view()
  expect(cardsIn(lane(container, 'Trim'))).toEqual(['owner/kit'])
  expect(cardsIn(lane(container, 'Turn off'))).toEqual(['idle'])
  const trim = card(container, 'owner/kit')
  expect(trim.textContent).toContain('skills.sh · 4 skills · 3.0 MB')
  expect(trim.textContent).toContain('3 of 4 skills never used.')
  expect(trim.textContent).toContain('120 tokens in every session, 60 of them unused.')
  expect(trim.querySelector('.skills-tidy-chip')?.textContent).toBe('kit-a3×')
  expect(button(trim, 'Keep the 1 used').className).toContain('btn-primary')
  button(trim, 'Keep all')
  const off = card(container, 'idle')
  expect(off.textContent).toContain('Nothing used in 30 days.')
  expect(button(off, 'Turn off').className).toContain('btn-primary')
  button(off, 'Keep all')
  const keep = card(container, 'Single skills')
  button(keep, 'Keep all')
  button(keep, 'Turn off')
  expect(card(container, 'owner/fresh').textContent).toContain(t('skills.tidyNew'))
})

it('turns a pack off, shows the result with Undo, counts it decided, and undoes it', async () => {
  const { container, api, refresh } = await view()
  expect(get(container, 'div[role="status"]').textContent).toContain('0/2 decided')
  await click(button(card(container, 'idle'), 'Turn off'))
  expect(api.setPlaceSkills).toHaveBeenCalledWith(
    { kind: 'base' },
    ['idle-a', 'idle-b'],
    null,
    false
  )
  expect(refresh).toHaveBeenCalled()
  expect(card(container, 'idle').textContent).toContain('Off in All spaces')
  expect(get(container, 'div[role="status"]').textContent).toContain('1/2 decided')
  await click(button(card(container, 'idle'), 'Undo'))
  expect(api.setPlaceSkills).toHaveBeenLastCalledWith(
    { kind: 'base' },
    ['idle-a', 'idle-b'],
    null,
    true
  )
  expect(button(card(container, 'idle'), 'Turn off')).toBeTruthy()
})

it('trims only unused skills older than 30 days', async () => {
  const { container, api } = await view()
  await click(button(card(container, 'owner/kit'), 'Keep the 1 used'))
  expect(api.setPlaceSkills).toHaveBeenCalledWith({ kind: 'base' }, ['kit-b', 'kit-c'], null, false)
  expect(card(container, 'owner/kit').textContent).toContain('Kept 1 used')
})

it('moves a kept pack into the Kept section without changing anything, and Undo puts it back', async () => {
  const { container, api } = await view()
  const keep = cardsIn(lane(container, 'Keep'))
  await click(button(card(container, 'idle'), 'Keep all'))
  expect(api.keepTidyPack).toHaveBeenCalledWith(rows[0].key, idle.id, ['idle-a', 'idle-b'])
  expect(api.setPlaceSkills).not.toHaveBeenCalled()
  expect(cardsIn(lane(container, 'Turn off'))).toEqual([])
  expect(kept(container)).toEqual(['idle'])
  expect(get(container, 'details').open).toBe(true)
  expect(get(container, 'div[role="status"]').textContent).toContain('1/2 decided')
  await click(button(get(container, 'li[aria-label="idle"]'), 'Undo'))
  expect(api.forgetTidyPack).toHaveBeenCalledWith(rows[0].key, idle.id)
  expect(cardsIn(lane(container, 'Turn off'))).toEqual(['idle'])
  expect(container.querySelector('details')).toBeNull()
  await click(button(card(container, 'mem'), 'Keep all'))
  expect(cardsIn(lane(container, 'Keep'))).toEqual(keep.filter((name) => name !== 'mem'))
  expect(get(container, 'div[role="status"]').textContent).toContain('0/2 decided')
})

it('shows packs kept earlier in the Kept section when the screen opens', async () => {
  const { container } = await view(usage, new Set(), {
    [rows[0].key]: { [idle.id]: { keptAt: NOW.getTime() - DAY, skills: ['idle-a', 'idle-b'] } },
    [rows[1].key]: { [kit.id]: { keptAt: NOW.getTime() - DAY, skills: ['kit-a'] } }
  })
  expect(kept(container)).toEqual(['idle'])
  expect(cardsIn(lane(container, 'Turn off'))).toEqual([])
})

it('leaves the card on the board and says so when Keep all or Undo cannot be saved', async () => {
  const { container, api } = await view()
  api.keepTidyPack.mockRejectedValueOnce(new Error('disk full'))
  await click(button(card(container, 'idle'), 'Keep all'))
  expect(container.textContent).toContain(t('skills.tidyKeepFailed', { error: 'disk full' }))
  expect(cardsIn(lane(container, 'Turn off'))).toEqual(['idle'])
  await click(button(card(container, 'idle'), 'Keep all'))
  api.forgetTidyPack.mockRejectedValueOnce(new Error('disk full'))
  await click(button(get(container, 'li[aria-label="idle"]'), 'Undo'))
  expect(container.textContent).toContain(t('skills.tidyUnkeepFailed', { error: 'disk full' }))
  expect(kept(container)).toEqual(['idle'])
})

it('says how many copies a Trim left on', async () => {
  const { container, api } = await view()
  api.setPlaceSkills.mockResolvedValueOnce({ ...done, changed: 1, skipped: 1, kept: 1 })
  await click(button(card(container, 'owner/kit'), 'Keep the 1 used'))
  expect(card(container, 'owner/kit').textContent).toContain(plural('skills.tidyLeftOn', 2))
})

it('does not show a decision that changed nothing as applied', async () => {
  const { container, api } = await view()
  api.setPlaceSkills.mockResolvedValueOnce({ ...done, changed: 0, skipped: 2, kept: 0 })
  await click(button(card(container, 'owner/kit'), 'Keep the 1 used'))
  expect(button(card(container, 'owner/kit'), 'Keep the 1 used')).toBeTruthy()
  expect(container.textContent).toContain(t('skills.tidyNothingChanged', { pack: 'owner/kit' }))
  expect(get(container, 'div[role="status"]').textContent).toContain('0/2 decided')
})

it('never suggests turning off a pack with a skill added under 30 days ago', () => {
  const recent = pack('family:recent', 'family', 'recent', [
    skill('old-a'),
    skill('old-b', 10, NOW.getTime() - 2 * DAY),
    skill('old-c', 10, NOW.getTime() - 2 * DAY)
  ])
  const w: PlaceWorld = { ...world, packs: [recent] }
  const on = { ...onInBase, packs: new Map([[recent.id, new Set(['old-a', 'old-b', 'old-c'])]]) }
  const [card] = tidyCards(w, on, usage, NOW)
  expect(card.lane).toBe('trim')
  expect(card.trimmed).toEqual(['old-a'])
})

it('sets the place being tidied with the picker and shows its tokens per session', async () => {
  const { container } = await view()
  expect(container.textContent).toContain(`${rows[0].tokens} tokens per session now`)
  await change(get(container, 'select'), rows[1].key)
  expect(cardsIn(lane(container, 'Turn off'))).toEqual(['idle'])
  expect(container.querySelectorAll('article')).toHaveLength(1)
  expect(container.textContent).toContain(`${rows[1].tokens} tokens per session now`)
})

it('offers to free old plugin versions and moves them to the Trash', async () => {
  const { container, api } = await view()
  const plugin = card(container, 'mem')
  expect(plugin.textContent).toContain('1.6 GB are old versions · Free them')
  await click(button(plugin, 'Free them'))
  expect(api.freeOldPluginVersions).toHaveBeenCalledWith('mem@m')
  expect(container.textContent).toContain('Old versions of mem moved to the Trash · 1.6 GB freed')
  api.freeOldPluginVersions.mockResolvedValueOnce(0)
  await click(button(plugin, 'Free them'))
  expect(container.textContent).toContain(t('skills.tidyFreedNone', { pack: 'mem' }))
})

it('lists a name two packs ship and says history does not say which copy ran', async () => {
  expect(sameNames(world, onInBase, usage)).toEqual([
    {
      name: 'review',
      copies: [
        { pack: mem, skill: mem.skills[1] },
        { pack: single, skill: single.skills[0] }
      ],
      calls: 5
    }
  ])
  const { container } = await view()
  const same = get(container, 'section[aria-label="Same name twice"]')
  expect(same.textContent).toContain(t('skills.tidySameIntro'))
  expect(same.textContent).toContain('5× in 30 days — history does not say which copy ran')
  expect(card(container, 'Single skills').textContent).toContain(
    '1 skill name also in another pack'
  )
})

it('keeps one copy by turning the name off for the other, and undoes it', async () => {
  const { container, api } = await view()
  const same = get(container, 'section[aria-label="Same name twice"]')
  expect(button(same, 'Keep this · Single skills').disabled).toBe(true)
  await click(button(same, 'Keep this · mem'))
  expect(api.setPlaceSkills).toHaveBeenCalledWith({ kind: 'base' }, ['review'], null, false)
  expect(button(same, 'Keep this · mem').textContent).toContain('Kept')
  await click(button(same, 'Undo'))
  expect(api.setPlaceSkills).toHaveBeenLastCalledWith({ kind: 'base' }, ['review'], null, true)
})

it('does not show Keep this as applied when the other copy stays on', async () => {
  const { container, api } = await view()
  const same = get(container, 'section[aria-label="Same name twice"]')
  api.setPlaceSkills.mockResolvedValueOnce({ ...done, changed: 0, skipped: 1, kept: 0 })
  await click(button(same, 'Keep this · mem'))
  expect(button(same, 'Keep this · mem').textContent).not.toContain('Kept')
  expect(container.textContent).toContain(t('skills.tidyNothingChanged', { pack: 'review' }))
})

it('keeps both copies until undone', async () => {
  const { container, api } = await view()
  const same = get(container, 'section[aria-label="Same name twice"]')
  await click(button(same, 'Keep both'))
  expect(same.textContent).toContain('Keeping both')
  await click(button(same, 'Undo'))
  expect(button(same, 'Keep both')).toBeTruthy()
  expect(api.setPlaceSkills).not.toHaveBeenCalled()
})

it('renames only a copy Moly controls, and puts the old name back on Undo', async () => {
  const { container, api } = await view()
  const same = get(container, 'section[aria-label="Same name twice"]')
  await click(button(same, 'Rename one…'))
  const dialog = get(document, 'dialog')
  const radios = [...dialog.querySelectorAll<HTMLInputElement>('input[type="radio"]')]
  expect(radios.map((radio) => [radio.disabled, radio.checked])).toEqual([
    [true, false],
    [false, true]
  ])
  expect(dialog.textContent).toContain(t('skills.renameWhy.plugin'))
  expect(get(dialog, 'input[class~="mono"]').value).toBe('review-single')
  await click(button(dialog, 'Rename'))
  expect(api.renameSkillCopy).toHaveBeenCalledWith('/home/.claude/skills/review', 'review-single')
  expect(same.textContent).toContain('Renamed the copy from Single skills to review-single')
  await click(button(same, 'Undo'))
  expect(api.undoSkillRename).toHaveBeenCalledWith('/home/.claude/skills/review-single', {
    name: 'review',
    folder: 'review'
  })
})

it('warns that a skills.sh update may bring a renamed name back', async () => {
  const twice = pack('skillssh:two', 'skillssh', 'owner/two', [skill('kit-a')])
  const doubled: PlaceWorld = { ...world, packs: [...packs, twice] }
  mockMoly({ readTidyKept: async () => ({}) })
  const { container } = render(
    createElement(TidyView, {
      world: doubled,
      rows: placeRows(doubled),
      usage,
      refresh: async () => undefined,
      gone: new Set<string>(),
      askDelete: () => {}
    })
  )
  await flush()
  const rows = [...container.querySelectorAll('.skills-tidy-same-row')]
  const kitRow = rows.find((row) => row.querySelector('b')?.textContent === 'kit-a')
  if (!(kitRow instanceof HTMLElement)) throw new Error('no kit-a row')
  expect(kitRow.textContent).toContain(t('skills.tidySameName', { name: 'kit-a' }))
  await click(button(kitRow, 'Rename one…'))
  expect(get(document, 'dialog').textContent).toContain(t('skills.renameSkillsSh'))
})

it('leaves a copy Moly placed from its library out of renaming', async () => {
  const placed = pack('single', 'single', 'Single skills', [
    { ...single.skills[0], fromLibrary: true }
  ])
  const stamped: PlaceWorld = {
    ...world,
    packs: packs.map((one) => (one === single ? placed : one))
  }
  mockMoly({ readTidyKept: async () => ({}) })
  const { container } = render(
    createElement(TidyView, {
      world: stamped,
      rows: placeRows(stamped),
      usage,
      refresh: async () => undefined,
      gone: new Set<string>(),
      askDelete: () => {}
    })
  )
  await flush()
  await click(button(get(container, 'section[aria-label="Same name twice"]'), 'Rename one…'))
  const dialog = get(document, 'dialog')
  const radios = [...dialog.querySelectorAll<HTMLInputElement>('input[type="radio"]')]
  expect(radios.map((radio) => radio.disabled)).toEqual([true, true])
  expect(dialog.textContent).toContain(t('skills.renameWhy.library'))
})

it('shows a refused rename and keeps the dialog open', async () => {
  const { container, api } = await view()
  api.renameSkillCopy.mockRejectedValueOnce(new Error('review breaks the SKILL.md format'))
  await click(button(get(container, 'section[aria-label="Same name twice"]'), 'Rename one…'))
  const dialog = get(document, 'dialog')
  await click(button(dialog, 'Rename'))
  expect(dialog.textContent).toContain('review breaks the SKILL.md format')
  expect(dialog.isConnected).toBe(true)
})

it('offers Delete… on a pack only once it is turned off, and drops a deleted pack', async () => {
  const { container, askDelete } = await view()
  const idleCard = (): HTMLElement => card(container, 'idle')
  expect(idleCard().textContent).not.toContain(t('skills.deletePack'))
  await click(button(idleCard(), 'Turn off'))
  await click(button(idleCard(), t('skills.deletePack')))
  expect(askDelete).toHaveBeenCalledWith(idle)
  await click(button(idleCard(), 'Undo'))
  expect(idleCard().textContent).not.toContain(t('skills.deletePack'))
  const { container: after } = await view(usage, new Set([idle.id]))
  expect(after.querySelector('article[aria-label="idle"]')).toBeNull()
})

it('says a pack Claude syncs can only be turned off', () => {
  const synced = pack('synced', 'synced', 'Synced', [skill('idle-a')])
  const offCard = tidyCards(world, onInBase, usage, NOW).find((one) => one.pack === idle)
  if (!offCard) throw new Error('Missing card')
  const syncedCard = { ...offCard, pack: synced }
  const { container } = render(
    createElement(TidyPackCard, {
      card: syncedCard,
      decision: {
        card: syncedCard,
        changes: [{ place: base, change: { names: ['idle-a'], plugin: null, on: false } }],
        off: true,
        line: { result: 'Off in All spaces', left: null }
      },
      row: rows[0],
      fixed: () => null,
      everywhere: null,
      twice: 0,
      busy: false,
      decide: () => {},
      keep: () => {},
      undo: () => {},
      free: () => {},
      showSame: () => {},
      askDelete: () => {}
    })
  )
  expect(container.textContent).toContain(t('skills.deleteSyncedNote'))
  expect(container.textContent).not.toContain(t('skills.deletePack'))
})

const space = (spaceId: string, label: string): SkillsScope => ({
  scope: { kind: 'space', spaceId },
  label,
  targets: []
})
const withMem = space('with', 'With mem')
const follows = space('follows', 'Follows')
const without = space('without', 'Without mem')
const spread: PlaceWorld = {
  ...world,
  scopes: [base, withMem, follows, without],
  spaces: [
    { id: 'with', configMode: 'own', plugins: { enabled: ['mem@m'], disabled: [] } },
    { id: 'follows', configMode: 'shared', plugins: { enabled: [], disabled: [] } },
    { id: 'without', configMode: 'own', plugins: { enabled: [], disabled: ['mem@m'] } }
  ],
  setPlugins: { with: [], without: [{ id: 'mem@m', enabledInBase: true }] }
}
function withSpacePlugin(
  place: PlaceWorld,
  spaceId: string,
  plugin: string,
  on: boolean
): PlaceWorld {
  return {
    ...place,
    spaces: place.spaces.map((one) =>
      one.id === spaceId
        ? {
            ...one,
            configMode: 'own',
            plugins: { enabled: on ? [plugin] : [], disabled: on ? [] : [plugin] }
          }
        : one
    )
  }
}
const memUnused: SkillUsage = { ...usage, skills: usage.skills.filter((use) => !use.pack) }
const memOff = { names: [], plugin: 'mem@m', on: false }

it('turns a plugin off from All spaces in each space that has it on, and nowhere else', () => {
  const [all, ...spaces] = placeRows(spread)
  expect(offEverywhere(all, placeRows(spread), mem)).toEqual([
    { place: withMem, change: memOff },
    { place: follows, change: memOff }
  ])
  expect(offEverywhere(all, rows, mem)).toEqual([])
  expect(offEverywhere(spaces[0], placeRows(spread), mem)).toBeNull()
  expect(offEverywhere(all, placeRows(spread), idle)).toBeNull()
})

it('turns a plugin off everywhere, counts a space it could not switch, and turns that one off on retry', async () => {
  const { container, api, askDelete, switchIn } = await view(memUnused, new Set(), {}, spread)
  const memCard = (): HTMLElement => card(container, 'mem')
  expect(cardsIn(lane(container, 'Turn off'))).toContain('mem')
  expect(memCard().textContent).not.toContain(t('skills.pluginPerSpace'))
  api.setPlaceSkills
    .mockImplementationOnce(async (...args: Parameters<typeof switchIn>) => ({
      ...(await switchIn(...args)),
      notes: ['With mem now has its own set']
    }))
    .mockRejectedValueOnce(new Error('locked'))
  await click(button(memCard(), 'Turn off everywhere'))
  expect(api.setPlaceSkills.mock.calls).toEqual([
    [withMem.scope, [], 'mem@m', false],
    [follows.scope, [], 'mem@m', false]
  ])
  expect(memCard().textContent).toContain(
    `${plural('skills.tidyOffInSpaces', 1)} · ${plural('skills.tidySpacesStillOn', 1)}`
  )
  expect(container.textContent).toContain('With mem now has its own set')
  expect(container.textContent).toContain(
    t('skills.tidyPlaceFailed', { place: 'Follows', error: 'locked' })
  )
  expect(memCard().textContent).not.toContain(t('skills.deletePack'))
  await click(button(memCard(), 'Turn off everywhere'))
  expect(api.setPlaceSkills).toHaveBeenLastCalledWith(follows.scope, [], 'mem@m', false)
  expect(memCard().textContent).toContain(plural('skills.tidyOffInSpaces', 2))
  await click(button(memCard(), t('skills.deletePack')))
  expect(askDelete).toHaveBeenCalledWith(mem)
})

it('undoes only the spaces it switched, and keeps one it could not switch back for another Undo', async () => {
  const { container, api, switchIn } = await view(memUnused, new Set(), {}, spread)
  const memCard = (): HTMLElement => card(container, 'mem')
  api.setPlaceSkills.mockImplementationOnce(switchIn).mockRejectedValueOnce(new Error('locked'))
  await click(button(memCard(), 'Turn off everywhere'))
  api.setPlaceSkills.mockClear()
  await click(button(memCard(), 'Undo'))
  expect(api.setPlaceSkills.mock.calls).toEqual([[withMem.scope, [], 'mem@m', true]])
  expect(button(memCard(), 'Turn off everywhere').className).toContain('btn-primary')
  await click(button(memCard(), 'Turn off everywhere'))
  api.setPlaceSkills.mockImplementationOnce(switchIn).mockRejectedValueOnce(new Error('locked'))
  await click(button(memCard(), 'Undo'))
  expect(memCard().textContent).toContain(
    `${plural('skills.tidyOffInSpaces', 1)} · ${plural('skills.tidySpacesStillOn', 1)}`
  )
  expect(memCard().textContent).not.toContain(t('skills.deletePack'))
  await click(button(memCard(), 'Undo'))
  expect(api.setPlaceSkills).toHaveBeenLastCalledWith(follows.scope, [], 'mem@m', true)
  expect(button(memCard(), 'Turn off everywhere').className).toContain('btn-primary')
})

it('offers Delete at once for a plugin no space has on', async () => {
  const { container, api, askDelete } = await view(memUnused)
  const memCard = card(container, 'mem')
  expect(memCard.textContent).toContain(t('skills.tidyOnInNoSpace', { name: 'mem' }))
  await click(button(memCard, t('skills.deletePack')))
  expect(askDelete).toHaveBeenCalledWith(mem)
  expect(api.setPlaceSkills).not.toHaveBeenCalled()
})
