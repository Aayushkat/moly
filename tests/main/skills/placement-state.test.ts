import { paths } from '../../../src/main/paths'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppState } from '../../../src/shared/types'
import { hashSkillFolder, STAMP_FILE } from '../../../src/main/skills/content-hash'
import {
  classifyPlacement,
  placementState,
  recordedPlacementState
} from '../../../src/main/skills/placement-state'
import { targetsFor, skillTargets, skillTargetId } from '../../../src/main/skills/targets'
import { tempRoot } from '../../fixtures/skills'

vi.mock('electron', () => ({ app: { getPath: () => '/unused' } }))

let root: string

beforeEach(() => {
  root = tempRoot('moly-placement')
})
function put(relative: string, text: string): void {
  const file = join(root, relative)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
}

const stamp = (hash: string, name = 's'): string =>
  JSON.stringify({ name, libraryHash: hash, contentHash: hash })

describe('targetsFor', () => {
  it('lists Base, own-config and project pairs, and Grok only for every space', () => {
    const state = {
      spaces: [
        { id: 'own', configMode: 'own', ownConfigDir: join(root, 'own') },
        { id: 'shared', configMode: 'shared', ownConfigDir: null },
        { id: 'half', configMode: 'own', ownConfigDir: null }
      ],
      projects: [{ id: 'p', repoPath: join(root, 'repo') }],
      aiAccounts: [{ id: 'a', configDir: join(root, 'acct') }]
    } as unknown as AppState
    expect(
      targetsFor(
        state,
        { claude: join(root, 'cb'), agents: join(root, 'ab'), codex: join(root, 'xb') },
        (id) => join(root, 'homes', id)
      ).map(({ scope, vendor, skillsDir: dir }) => [scope, vendor, dir])
    ).toEqual([
      [{ kind: 'base' }, 'claude', join(root, 'cb', 'skills')],
      [{ kind: 'base' }, 'codex', join(root, 'ab', 'skills')],
      [{ kind: 'space', spaceId: 'own' }, 'claude', join(root, 'own', 'claude', 'skills')],
      [{ kind: 'space', spaceId: 'own' }, 'codex', join(root, 'own', 'codex', 'skills')],
      [{ kind: 'space', spaceId: 'own' }, 'grok', join(root, 'homes/own/.agents/skills')],
      [{ kind: 'space', spaceId: 'shared' }, 'grok', join(root, 'homes/shared/.agents/skills')],
      [{ kind: 'space', spaceId: 'half' }, 'grok', join(root, 'homes/half/.agents/skills')],
      [{ kind: 'project', projectId: 'p' }, 'claude', join(root, 'repo', '.claude', 'skills')],
      [{ kind: 'project', projectId: 'p' }, 'codex', join(root, 'repo', '.agents', 'skills')]
    ])
  })
})

describe('classifyPlacement', () => {
  const skills = (): string => join(root, 'skills')
  let hash: string

  beforeEach(async () => {
    put('lib/s/SKILL.md', 'one')
    hash = await hashSkillFolder(join(root, 'lib/s'))
  })

  it('absent when nothing is at the name', async () => {
    expect(await classifyPlacement(skills(), 's', hash)).toBe('absent')
    expect(await classifyPlacement(skills(), 's')).toBe('absent')
  })

  it('current when folder, stamp and library agree', async () => {
    put('skills/s/SKILL.md', 'one')
    put(`skills/s/${STAMP_FILE}`, stamp(hash))
    expect(await classifyPlacement(skills(), 's', hash)).toBe('current')
    expect(await classifyPlacement(skills(), 's')).toBe('current')
  })

  it('outdated when the library moved on and the folder is untouched', async () => {
    put('skills/s/SKILL.md', 'one')
    put(`skills/s/${STAMP_FILE}`, stamp(hash))
    expect(await classifyPlacement(skills(), 's', 'newer')).toBe('outdated')
    expect(await classifyPlacement(skills(), 's')).toBe('current')
  })

  it('edited when the folder no longer matches its stamp, whatever the library holds', async () => {
    put('skills/s/SKILL.md', 'changed')
    put(`skills/s/${STAMP_FILE}`, stamp(hash))
    expect(await classifyPlacement(skills(), 's', hash)).toBe('edited')
    expect(await classifyPlacement(skills(), 's', 'newer')).toBe('edited')
    expect(await classifyPlacement(skills(), 's')).toBe('edited')
  })

  it.each([
    ['no stamp', null],
    ['an unreadable stamp', () => '{'],
    ['a stamp for another name', (h: string) => stamp(h, 'other')],
    ['a stamp without a hash', () => JSON.stringify({ name: 's' })],
    ['only a library hash', (h: string) => JSON.stringify({ name: 's', libraryHash: h })],
    ['only a content hash', (h: string) => JSON.stringify({ name: 's', contentHash: h })]
  ])('foreign with %s', async (_label, stampText) => {
    put('skills/s/SKILL.md', 'one')
    if (stampText !== null) put(`skills/s/${STAMP_FILE}`, stampText(hash))
    expect(await classifyPlacement(skills(), 's', hash)).toBe('foreign')
    expect(await classifyPlacement(skills(), 's')).toBe('foreign')
  })

  it.each([
    [
      'a stamp that is a link',
      () => {
        put('skills/s/SKILL.md', 'one')
        put('elsewhere.json', stamp(hash))
        symlinkSync(join(root, 'elsewhere.json'), join(root, 'skills/s', STAMP_FILE))
      }
    ],
    [
      'a link in place of the folder',
      () => {
        put('real/SKILL.md', 'one')
        put(`real/${STAMP_FILE}`, stamp(hash))
        mkdirSync(skills(), { recursive: true })
        symlinkSync(join(root, 'real'), join(skills(), 's'))
      }
    ],
    ['a plain file in place of the folder', () => put('skills/s', 'file')]
  ])('foreign with %s', async (_label, arrange) => {
    arrange()
    expect(await classifyPlacement(skills(), 's', hash)).toBe('foreign')
    expect(await classifyPlacement(skills(), 's')).toBe('foreign')
  })
})

describe('placementState', () => {
  const facts = {
    present: true,
    isFolder: true,
    stamp: { libraryHash: 'a', contentHash: 'a' },
    folderHash: 'a',
    libraryHash: 'a'
  }

  it.each([
    ['absent', { present: false }],
    ['current', {}],
    ['current', { stamp: { libraryHash: 'a', contentHash: 'b' }, folderHash: 'b' }],
    ['outdated', { libraryHash: 'b' }],
    ['edited', { folderHash: 'x' }],
    ['edited', { folderHash: 'x', libraryHash: 'b' }],
    ['foreign', { stamp: null, folderHash: null }],
    ['foreign', { isFolder: false }]
  ])('%s', (state, change) => {
    expect(placementState({ ...facts, ...change })).toBe(state)
  })
})

it('derives target ids and runtime paths from the same target catalogue', () => {
  vi.spyOn(paths, 'claudeBase').mockReturnValue(join(root, 'claude'))
  vi.spyOn(paths, 'agentsBase').mockReturnValue(join(root, 'agents'))
  vi.spyOn(paths, 'strictHome').mockImplementation((id) => join(root, 'homes', id))
  const state = {
    spaces: [{ id: 's', configMode: 'shared', ownConfigDir: null }],
    projects: [{ id: 'p', repoPath: join(root, 'repo') }]
  } as unknown as AppState
  try {
    expect(skillTargets(state).map((target) => [skillTargetId(target), target.skillsDir])).toEqual([
      ['base:claude', join(root, 'claude/skills')],
      ['base:codex', join(root, 'agents/skills')],
      ['space:s:grok', join(root, 'homes/s/.agents/skills')],
      ['project:p:claude', join(root, 'repo/.claude/skills')],
      ['project:p:codex', join(root, 'repo/.agents/skills')]
    ])
  } finally {
    vi.restoreAllMocks()
  }
})

it('marks an absent recorded copy outdated only when its skills folder is missing', async () => {
  const dir = join(root, 'missing/skills')
  expect(await recordedPlacementState('absent', dir, true)).toBe('outdated')
  expect(await recordedPlacementState('absent', dir, false)).toBe('absent')
  expect(await recordedPlacementState('foreign', dir, true)).toBe('foreign')
  mkdirSync(dir, { recursive: true })
  expect(await recordedPlacementState('absent', dir, true)).toBe('absent')
})
