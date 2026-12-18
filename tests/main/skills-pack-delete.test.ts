import { mkdirSync } from 'node:fs'
import { chmod, lstat, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { packDeletion, type DeleteRoots } from '../../src/main/skills/pack-delete'
import { moveToTrash } from '../../src/main/trash'
import { STAMP_FILE } from '../../src/main/skills/content-hash'
import { stampContent } from '../../src/main/skills/placement-state'
import { t } from '../../src/renderer/src/strings/t'
import type { PackRef } from '../../src/shared/types'
import { tempRoot, writeSkill } from '../fixtures/skills'
import { expectMode } from '../fixtures/fs'

vi.mock('electron', () => ({ app: { getPath: () => '/unused' } }))

interface Home {
  root: string
  roots: DeleteRoots
  trash: string
  path(relative: string): string
  json(relative: string, value: unknown): Promise<void>
  read(relative: string): Promise<unknown>
}

function home(): Home {
  const root = tempRoot('pack-delete')
  const path = (relative: string): string => join(root, relative)
  mkdirSync(path('Trash'))
  return {
    root,
    trash: path('Trash'),
    roots: {
      home: root,
      claude: path('claude'),
      agents: path('agents'),
      claudeSets: [path('sets/own/claude')],
      places: [
        { skillsDir: path('sets/own/claude/skills'), repository: null },
        { skillsDir: path('repo/.claude/skills'), repository: 'Shop' },
        { skillsDir: path('repo/.agents/skills'), repository: 'Shop' }
      ],
      projects: [{ claude: path('repo/.claude'), repository: 'Shop' }]
    },
    path,
    async json(relative, value) {
      await mkdir(dirname(path(relative)), { recursive: true })
      await writeFile(path(relative), JSON.stringify(value))
    },
    read: async (relative) => JSON.parse(await readFile(path(relative), 'utf8')) as unknown
  }
}

const exists = (path: string): Promise<boolean> =>
  lstat(path).then(
    () => true,
    () => false
  )

async function link(target: string, path: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await symlink(target, path)
}

// A copy Moly placed in a project carries its stamp.
async function placedCopy(folder: string, name: string): Promise<void> {
  await writeSkill(folder, name)
  await writeFile(join(folder, STAMP_FILE), stampContent(name, 'h', 'h'))
}

function deletion(h: Home): ReturnType<typeof packDeletion> {
  return packDeletion(
    () => h.roots,
    (path) => moveToTrash(path, h.trash)
  )
}

it('moves an item into the Trash under a free name and says where it went', async () => {
  const h = home()
  await writeSkill(h.path('a/review'), 'review')
  await writeSkill(h.path('b/review'), 'review')
  expect(await moveToTrash(h.path('a/review'), h.trash)).toBe(join(h.trash, 'review'))
  expect(await moveToTrash(h.path('b/review'), h.trash)).toBe(join(h.trash, 'review 2'))
  expect(await exists(join(h.trash, 'review 2/SKILL.md'))).toBe(true)
})

it('uninstalls a plugin from every set, moves its cached versions to the Trash, and puts it back', async () => {
  const h = home()
  await writeSkill(h.path('claude/plugins/cache/market/mem/1.0.0/skills/recall'), 'recall')
  await writeSkill(h.path('claude/plugins/cache/market/mem/2.0.0/skills/recall'), 'recall')
  const install = [{ scope: 'user', installPath: '/x', version: '2.0.0' }]
  const registry = { version: 2, plugins: { 'mem@market': install, 'kit@market': install } }
  await h.json('claude/plugins/installed_plugins.json', registry)
  await h.json('sets/own/claude/plugins/installed_plugins.json', registry)
  await h.json('dotfiles/settings.json', { model: 'opus', enabledPlugins: { 'mem@market': true } })
  await chmod(h.path('dotfiles/settings.json'), 0o644)
  await link(h.path('dotfiles/settings.json'), h.path('claude/settings.json'))
  await h.json('repo/.claude/settings.json', { enabledPlugins: { 'mem@market': true } })
  const mem: PackRef = { kind: 'plugin', source: 'mem@market', skills: [] }
  const { plan, remove, putBack } = deletion(h)

  const planned = await plan(mem)
  const cache = h.path('claude/plugins/cache/market/mem')
  expect(planned.items).toEqual([{ path: cache, size: planned.size, link: false }])
  expect(planned.size).toBeGreaterThan(0)
  expect(planned.repositories).toEqual(['Shop'])
  expect(planned.home).toBe(h.root)

  const { id, size } = await remove(mem)
  expect(size).toBe(planned.size)
  expect(await exists(cache)).toBe(false)
  expect(await exists(join(h.trash, 'mem/2.0.0/skills/recall/SKILL.md'))).toBe(true)
  for (const file of ['claude', 'sets/own/claude'])
    expect(await h.read(`${file}/plugins/installed_plugins.json`)).toEqual({
      version: 2,
      plugins: { 'kit@market': install }
    })
  expect(await h.read('claude/settings.json')).toEqual({ model: 'opus', enabledPlugins: {} })
  expect((await lstat(h.path('claude/settings.json'))).isSymbolicLink()).toBe(true)
  await expectMode(h.path('dotfiles/settings.json'), 0o644)
  expect(await h.read('repo/.claude/settings.json')).toEqual({ enabledPlugins: {} })

  await putBack(id)
  expect(await exists(join(cache, '1.0.0/skills/recall/SKILL.md'))).toBe(true)
  expect(await h.read('claude/plugins/installed_plugins.json')).toEqual(registry)
  expect(await h.read('sets/own/claude/plugins/installed_plugins.json')).toEqual(registry)
  expect(await h.read('claude/settings.json')).toEqual({
    model: 'opus',
    enabledPlugins: { 'mem@market': true }
  })
  expect(await h.read('repo/.claude/settings.json')).toEqual({
    enabledPlugins: { 'mem@market': true }
  })
})

it('removes a skills.sh pack: its folders, the links to them, its lock entries and copies in a repository', async () => {
  const h = home()
  await writeSkill(h.path('agents/skills/kit-a'), 'kit-a')
  await writeSkill(h.path('agents/skills/kit-b'), 'kit-b')
  await writeSkill(h.path('agents/skills/other'), 'other')
  await link(h.path('agents/skills/kit-a'), h.path('claude/skills/kit-a'))
  await link(h.path('agents/skills/kit-b'), h.path('claude/skills/b-renamed'))
  await placedCopy(h.path('repo/.claude/skills/kit-a'), 'kit-a')
  const lock = {
    version: 3,
    skills: {
      'kit-a': { source: 'owner/kit' },
      'kit-b': { source: 'owner/kit' },
      other: { source: 'owner/other' }
    }
  }
  const lockText = `${JSON.stringify(lock, null, 2)}\n`
  await writeFile(h.path('agents/.skill-lock.json'), lockText)
  const kit: PackRef = {
    kind: 'skillssh',
    source: 'owner/kit',
    skills: [
      { name: 'kit-a', path: h.path('agents/skills/kit-a') },
      { name: 'kit-b', path: h.path('agents/skills/kit-b') }
    ]
  }
  const { plan, remove, putBack } = deletion(h)

  const planned = await plan(kit)
  expect(planned.items.map(({ path, link }) => [path.slice(h.root.length + 1), link])).toEqual([
    ['claude/skills/b-renamed', true],
    ['claude/skills/kit-a', true],
    ['agents/skills/kit-a', false],
    ['agents/skills/kit-b', false]
  ])
  expect(planned.repositories).toEqual([])

  const { id } = await remove(kit)
  for (const gone of ['agents/skills/kit-a', 'claude/skills/b-renamed'])
    expect(await exists(h.path(gone))).toBe(false)
  expect(await exists(h.path('agents/skills/other/SKILL.md'))).toBe(true)
  expect(await h.read('agents/.skill-lock.json')).toEqual({
    version: 3,
    skills: { other: { source: 'owner/other' } }
  })

  await putBack(id)
  expect(await exists(h.path('claude/skills/b-renamed/SKILL.md'))).toBe(true)
  expect(await exists(h.path('repo/.claude/skills/kit-a/SKILL.md'))).toBe(true)
  expect(await readFile(h.path('agents/.skill-lock.json'), 'utf8')).toBe(lockText)
})

it('removes a git suite with the folders linking into it', async () => {
  const h = home()
  await writeSkill(h.path('claude/skills/devkit/browse'), 'browse')
  await writeSkill(h.path('claude/skills/devkit/ship'), 'ship')
  await link(h.path('claude/skills/devkit/browse'), h.path('claude/skills/browse'))
  await link(h.path('claude/skills/devkit/ship'), h.path('agents/skills/ship'))
  await writeSkill(h.path('claude/skills/mine'), 'mine')
  const suite: PackRef = {
    kind: 'suite',
    source: h.path('claude/skills/devkit'),
    skills: [{ name: 'browse', path: h.path('claude/skills/devkit/browse') }]
  }
  const planned = await deletion(h).plan(suite)
  expect(planned.items.map(({ path, link }) => [path.slice(h.root.length + 1), link])).toEqual([
    ['claude/skills/browse', true],
    ['agents/skills/ship', true],
    ['claude/skills/devkit', false]
  ])
  await deletion(h).remove(suite)
  expect(await exists(h.path('claude/skills/devkit'))).toBe(false)
  expect(await exists(h.path('claude/skills/mine/SKILL.md'))).toBe(true)
})

it('removes single skills from every place they are in, once each, and keeps a project skill of the same name', async () => {
  const h = home()
  await writeSkill(h.path('claude/skills/group/notes'), 'notes')
  await writeSkill(h.path('agents/skills/notes'), 'notes')
  await writeSkill(h.path('sets/own/claude/skills/notes'), 'notes')
  await mkdir(h.path('repo/.agents/skills/notes'), { recursive: true })
  await writeSkill(h.path('repo/.claude/skills/notes'), 'notes')
  await link(h.path('agents/skills'), h.path('linked/skills'))
  h.roots.places.push({ skillsDir: h.path('linked/skills'), repository: null })
  const single: PackRef = {
    kind: 'single',
    source: h.path('claude/skills'),
    skills: [{ name: 'notes', path: h.path('claude/skills/group/notes') }]
  }
  const planned = await deletion(h).plan(single)
  expect(planned.items.map(({ path }) => path.slice(h.root.length + 1))).toEqual([
    'claude/skills/group/notes',
    'agents/skills/notes',
    'sets/own/claude/skills/notes'
  ])
  expect(planned.repositories).toEqual([])
})

it('refuses a synced pack and a path outside the skills folders, and moves nothing', async () => {
  const h = home()
  await writeSkill(h.path('claude/skills/synced/notes'), 'notes')
  await writeSkill(h.path('elsewhere/notes'), 'notes')
  const { plan, remove } = deletion(h)
  await expect(
    remove({ kind: 'synced', source: h.path('claude/skills/synced'), skills: [] })
  ).rejects.toThrow(t('skills.deleteSynced'))
  await expect(
    plan({
      kind: 'single',
      source: '',
      skills: [{ name: 'notes', path: h.path('elsewhere/notes') }]
    })
  ).rejects.toThrow(t('skills.deleteOutside', { path: h.path('elsewhere/notes') }))
  await expect(
    plan({ kind: 'suite', source: h.path('claude/skills'), skills: [] })
  ).rejects.toThrow(t('skills.deleteOutside', { path: h.path('claude/skills') }))
  await link(h.path('elsewhere'), h.path('claude/skills/out'))
  for (const path of [
    `${h.path('claude/skills')}/../../elsewhere/notes`,
    h.path('claude/skills/out/notes')
  ])
    await expect(
      remove({ kind: 'single', source: '', skills: [{ name: 'notes', path }] })
    ).rejects.toThrow(t('skills.deleteOutside', { path }))
  expect(await exists(h.path('elsewhere/notes/SKILL.md'))).toBe(true)
})

it('puts back what already moved when one item cannot go to the Trash', async () => {
  const h = home()
  await writeSkill(h.path('agents/skills/kit-a'), 'kit-a')
  await writeSkill(h.path('agents/skills/kit-b'), 'kit-b')
  await h.json('agents/.skill-lock.json', { skills: { 'kit-a': { source: 'owner/kit' } } })
  const failing = packDeletion(
    () => h.roots,
    async (path) => {
      if (path.endsWith('kit-b')) throw new Error('busy')
      return moveToTrash(path, h.trash)
    }
  )
  const kit: PackRef = {
    kind: 'skillssh',
    source: 'owner/kit',
    skills: ['kit-a', 'kit-b'].map((name) => ({ name, path: h.path(`agents/skills/${name}`) }))
  }
  await expect(failing.remove(kit)).rejects.toThrow('busy')
  expect(await exists(h.path('agents/skills/kit-a/SKILL.md'))).toBe(true)
  expect(await h.read('agents/.skill-lock.json')).toEqual({
    skills: { 'kit-a': { source: 'owner/kit' } }
  })
})

it('puts nothing back over a folder that took its place, and forgets a put-back pack', async () => {
  const h = home()
  await writeSkill(h.path('agents/skills/kit-a'), 'kit-a')
  const kit: PackRef = {
    kind: 'skillssh',
    source: 'owner/kit',
    skills: [{ name: 'kit-a', path: h.path('agents/skills/kit-a') }]
  }
  const { remove, putBack } = deletion(h)
  const { id } = await remove(kit)
  await writeSkill(h.path('agents/skills/kit-a'), 'kit-a')
  await expect(putBack(id)).rejects.toThrow(
    t('skills.putBackTaken', { path: h.path('agents/skills/kit-a') })
  )
  expect(await exists(join(h.trash, 'kit-a/SKILL.md'))).toBe(true)
  await expect(putBack('unknown')).rejects.toThrow(t('skills.putBackGone'))
})

it('finishes an interrupted put-back when it is tried again', async () => {
  const h = home()
  await writeSkill(h.path('claude/plugins/cache/market/mem/1.0.0/skills/recall'), 'recall')
  await h.json('claude/plugins/installed_plugins.json', { plugins: { 'mem@market': [] } })
  await h.json('claude/settings.json', { enabledPlugins: { 'mem@market': true } })
  const mem: PackRef = { kind: 'plugin', source: 'mem@market', skills: [] }
  const { remove, putBack } = deletion(h)
  const { id } = await remove(mem)
  await writeFile(h.path('claude/settings.json'), '{ half written')

  await expect(putBack(id)).rejects.toThrow()
  expect(await exists(h.path('claude/plugins/cache/market/mem/1.0.0'))).toBe(true)
  await h.json('claude/settings.json', { enabledPlugins: {} })
  await putBack(id)
  expect(await h.read('claude/plugins/installed_plugins.json')).toEqual({
    plugins: { 'mem@market': [] }
  })
  expect(await h.read('claude/settings.json')).toEqual({ enabledPlugins: { 'mem@market': true } })
})

it('names both the failure and what could not be put back when undoing a failed delete fails', async () => {
  const h = home()
  await writeSkill(h.path('agents/skills/kit-a'), 'kit-a')
  await writeSkill(h.path('agents/skills/kit-b'), 'kit-b')
  const failing = packDeletion(
    () => h.roots,
    async (path) => {
      if (!path.endsWith('kit-b')) return moveToTrash(path, h.trash)
      await writeSkill(h.path('agents/skills/kit-a'), 'kit-a')
      throw new Error('busy.')
    }
  )
  const kit: PackRef = {
    kind: 'skillssh',
    source: 'owner/kit',
    skills: ['kit-a', 'kit-b'].map((name) => ({ name, path: h.path(`agents/skills/${name}`) }))
  }
  await expect(failing.remove(kit)).rejects.toThrow(
    t('skills.deleteStuck', {
      error: 'busy.',
      rollback: t('skills.putBackTaken', { path: h.path('agents/skills/kit-a') })
    })
  )
})

it('finishes a put-back that stopped after the folder a link lived in went missing', async () => {
  const h = home()
  await writeSkill(h.path('agents/skills/kit-a'), 'kit-a')
  await h.json('agents/.skill-lock.json', { skills: { 'kit-a': { source: 'owner/kit' } } })
  await link(h.path('agents/skills/kit-a'), h.path('repo/.claude/skills/kit-a'))
  const kit: PackRef = {
    kind: 'skillssh',
    source: 'owner/kit',
    skills: [{ name: 'kit-a', path: h.path('agents/skills/kit-a') }]
  }
  const { remove, putBack } = deletion(h)
  const { id } = await remove(kit)
  await rm(h.path('repo/.claude/skills'), { recursive: true })
  await mkdir(h.path('repo/.claude/skills'), { mode: 0o500 })

  await expect(putBack(id)).rejects.toThrow(h.path('repo/.claude/skills/kit-a'))
  expect(await exists(h.path('agents/skills/kit-a/SKILL.md'))).toBe(true)

  await chmod(h.path('repo/.claude/skills'), 0o700)
  await putBack(id)
  expect(await exists(h.path('agents/skills/kit-a/SKILL.md'))).toBe(true)
  expect((await lstat(h.path('repo/.claude/skills/kit-a'))).isSymbolicLink()).toBe(true)
  expect(await h.read('agents/.skill-lock.json')).toEqual({
    skills: { 'kit-a': { source: 'owner/kit' } }
  })
})

it('recreates the folder a link lived in when it is gone', async () => {
  const h = home()
  await writeSkill(h.path('agents/skills/kit-a'), 'kit-a')
  await h.json('agents/.skill-lock.json', { skills: { 'kit-a': { source: 'owner/kit' } } })
  await link(h.path('agents/skills/kit-a'), h.path('repo/.claude/skills/kit-a'))
  const kit: PackRef = {
    kind: 'skillssh',
    source: 'owner/kit',
    skills: [{ name: 'kit-a', path: h.path('agents/skills/kit-a') }]
  }
  const { remove, putBack } = deletion(h)
  const { id } = await remove(kit)
  await rm(h.path('repo/.claude/skills'), { recursive: true })

  await putBack(id)
  expect((await lstat(h.path('repo/.claude/skills/kit-a'))).isSymbolicLink()).toBe(true)
  expect(await h.read('agents/.skill-lock.json')).toEqual({
    skills: { 'kit-a': { source: 'owner/kit' } }
  })
})

const ENABLED = ['alpha@market', 'mem@market', 'zeta@market']

async function projectSettings(h: Home, name: string, text: string, mode = 0o644): Promise<string> {
  const file = h.path(`repo/.claude/${name}`)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, text)
  await chmod(file, mode)
  return file
}

it('keeps the indentation and key order of a settings file on Delete and restores its exact bytes on Put back', async () => {
  const h = home()
  const text = `${JSON.stringify(
    {
      z: 1,
      enabledPlugins: Object.fromEntries(ENABLED.map((id) => [id, true])),
      a: { nested: [1, 2] }
    },
    null,
    4
  )}\n`
  const file = await projectSettings(h, 'settings.json', text)
  const mem: PackRef = { kind: 'plugin', source: 'mem@market', skills: [] }
  const { remove, putBack } = deletion(h)

  const { id } = await remove(mem)
  const after = await readFile(file, 'utf8')
  expect(after).toBe(
    `${JSON.stringify({ z: 1, enabledPlugins: { 'alpha@market': true, 'zeta@market': true }, a: { nested: [1, 2] } }, null, 4)}\n`
  )

  await putBack(id)
  expect(await readFile(file, 'utf8')).toBe(text)
})

it('puts a plugin back in its place in a file that changed after Delete', async () => {
  const h = home()
  const enabled = Object.fromEntries(ENABLED.map((id) => [id, true]))
  const file = await projectSettings(
    h,
    'settings.json',
    JSON.stringify({ enabledPlugins: enabled }, null, '\t')
  )
  const mem: PackRef = { kind: 'plugin', source: 'mem@market', skills: [] }
  const { remove, putBack } = deletion(h)

  const { id } = await remove(mem)
  await writeFile(
    file,
    `{\n\t"extra": 1,\n\t"enabledPlugins": {\n\t\t"alpha@market": true,\n\t\t"zeta@market": true\n\t}\n}\n`
  )
  await putBack(id)

  expect(await readFile(file, 'utf8')).toBe(
    '{\n\t"extra": 1,\n\t"enabledPlugins": {\n\t\t"alpha@market": true,\n\t\t"mem@market": true,\n\t\t"zeta@market": true\n\t}\n}\n'
  )
})

it('keeps the mode of a settings file through Delete and Put back, whatever the umask', async () => {
  const h = home()
  const file = await projectSettings(
    h,
    'settings.local.json',
    JSON.stringify({ enabledPlugins: { 'mem@market': true } }),
    0o664
  )
  const mem: PackRef = { kind: 'plugin', source: 'mem@market', skills: [] }
  const { remove, putBack } = deletion(h)
  const umask = process.umask(0o022)
  try {
    const { id } = await remove(mem)
    await expectMode(file, 0o664)
    await putBack(id)
    await expectMode(file, 0o664)
  } finally {
    process.umask(umask)
  }
})

it('refuses anything inside the synced folder whatever kind is sent', async () => {
  const h = home()
  const notes = h.path('claude/skills/synced/acct/notes')
  await writeSkill(notes, 'notes')
  const { plan, remove } = deletion(h)
  const sent: PackRef[] = [
    { kind: 'suite', source: h.path('claude/skills/synced'), skills: [] },
    { kind: 'single', source: '', skills: [{ name: 'notes', path: notes }] },
    { kind: 'family', source: '', skills: [{ name: 'notes', path: notes }] },
    { kind: 'skillssh', source: 'owner/kit', skills: [{ name: 'notes', path: notes }] }
  ]
  for (const pack of sent) {
    await expect(plan(pack)).rejects.toThrow(t('skills.deleteSynced'))
    await expect(remove(pack)).rejects.toThrow(t('skills.deleteSynced'))
  }
  expect(await exists(join(notes, 'SKILL.md'))).toBe(true)
})

it('keeps the real folder of the same name that skills.sh did not install', async () => {
  const h = home()
  await writeSkill(h.path('agents/skills/kit-a'), 'kit-a')
  await writeSkill(h.path('claude/skills/kit-a'), 'kit-a')
  await writeSkill(h.path('sets/own/claude/skills/kit-a'), 'kit-a')
  const kit: PackRef = {
    kind: 'skillssh',
    source: 'owner/kit',
    skills: [{ name: 'kit-a', path: h.path('agents/skills/kit-a') }]
  }
  const planned = await deletion(h).plan(kit)
  expect(planned.items.map(({ path }) => path.slice(h.root.length + 1))).toEqual([
    'agents/skills/kit-a'
  ])
  await deletion(h).remove(kit)
  expect(await exists(h.path('claude/skills/kit-a/SKILL.md'))).toBe(true)
  expect(await exists(h.path('sets/own/claude/skills/kit-a/SKILL.md'))).toBe(true)
})

it('treats a skill path with a trailing slash as the same folder and drops its lock entry', async () => {
  const h = home()
  await writeSkill(h.path('agents/skills/kit-a'), 'kit-a')
  await h.json('agents/.skill-lock.json', { skills: { 'kit-a': { source: 'owner/kit' } } })
  const kit: PackRef = {
    kind: 'skillssh',
    source: 'owner/kit',
    skills: [{ name: 'kit-a', path: `${h.path('agents/skills/kit-a')}/` }]
  }
  await deletion(h).remove(kit)
  expect(await exists(h.path('agents/skills/kit-a'))).toBe(false)
  expect(await h.read('agents/.skill-lock.json')).toEqual({ skills: {} })
})

it('skips a project whose skills folder is a file or a link loop and deletes elsewhere', async () => {
  const h = home()
  await writeSkill(h.path('agents/skills/kit-a'), 'kit-a')
  await mkdir(h.path('repo/.claude'), { recursive: true })
  await writeFile(h.path('repo/.claude/skills'), 'not a folder')
  await link(h.path('repo/.agents/skills'), h.path('repo/.agents/skills'))
  const kit: PackRef = {
    kind: 'skillssh',
    source: 'owner/kit',
    skills: [{ name: 'kit-a', path: h.path('agents/skills/kit-a') }]
  }
  const { plan, remove } = deletion(h)
  expect((await plan(kit)).items.map(({ path }) => path)).toEqual([h.path('agents/skills/kit-a')])
  await remove(kit)
  expect(await exists(h.path('agents/skills/kit-a'))).toBe(false)
})

it('keeps a stamped project copy of the same name when a skills.sh pack is deleted', async () => {
  const h = home()
  await writeSkill(h.path('agents/skills/kit-a'), 'kit-a')
  await placedCopy(h.path('repo/.claude/skills/kit-a'), 'kit-a')
  const kit: PackRef = {
    kind: 'skillssh',
    source: 'owner/kit',
    skills: [{ name: 'kit-a', path: h.path('agents/skills/kit-a') }]
  }
  await deletion(h).remove(kit)
  expect(await exists(h.path('repo/.claude/skills/kit-a/SKILL.md'))).toBe(true)
})

it('deletes a synced folder that has its own SKILL.md as an ordinary skill', async () => {
  const h = home()
  await writeSkill(h.path('claude/skills/synced'), 'synced')
  const own: PackRef = {
    kind: 'single',
    source: '',
    skills: [{ name: 'synced', path: h.path('claude/skills/synced') }]
  }
  await deletion(h).remove(own)
  expect(await exists(h.path('claude/skills/synced'))).toBe(false)
})

it('refuses Claude synced link found by name, not only the paths sent', async () => {
  const h = home()
  await mkdir(h.path('claude/skills'), { recursive: true })
  await mkdir(h.path('elsewhere/synced/acct'), { recursive: true })
  await link(h.path('elsewhere/synced'), h.path('claude/skills/synced'))
  await writeSkill(h.path('agents/skills/synced'), 'synced')
  const pack: PackRef = {
    kind: 'single',
    source: '',
    skills: [{ name: 'synced', path: h.path('agents/skills/synced') }]
  }
  await expect(deletion(h).remove(pack)).rejects.toThrow(t('skills.deleteSynced'))
  expect(await exists(h.path('claude/skills/synced'))).toBe(true)
  expect(await exists(h.path('agents/skills/synced/SKILL.md'))).toBe(true)
})

it('puts a plugin back without a project whose folder is gone, and names that project', async () => {
  const h = home()
  await writeSkill(h.path('claude/plugins/cache/market/mem/1.0.0/skills/recall'), 'recall')
  const registry = { plugins: { 'mem@market': [{ scope: 'user' }] } }
  await h.json('claude/plugins/installed_plugins.json', registry)
  await h.json('claude/settings.json', { enabledPlugins: { 'mem@market': true } })
  await h.json('repo/.claude/settings.json', { enabledPlugins: { 'mem@market': true } })
  const mem: PackRef = { kind: 'plugin', source: 'mem@market', skills: [] }
  const { remove, putBack } = deletion(h)
  const { id } = await remove(mem)
  await rm(h.path('repo'), { recursive: true })

  expect(await putBack(id)).toBe(t('skills.putBackSkipped', { projects: 'Shop' }))
  expect(await exists(h.path('claude/plugins/cache/market/mem/1.0.0/skills/recall/SKILL.md'))).toBe(
    true
  )
  expect(await h.read('claude/plugins/installed_plugins.json')).toEqual(registry)
  expect(await h.read('claude/settings.json')).toEqual({ enabledPlugins: { 'mem@market': true } })
  expect(await exists(h.path('repo'))).toBe(false)
  await expect(putBack(id)).rejects.toThrow(t('skills.putBackGone'))
})

it('puts a skills.sh pack back without a project whose folder is gone, and names that project', async () => {
  const h = home()
  await writeSkill(h.path('agents/skills/kit-a'), 'kit-a')
  const lock = { skills: { 'kit-a': { source: 'owner/kit' } } }
  await h.json('agents/.skill-lock.json', lock)
  await link(h.path('agents/skills/kit-a'), h.path('claude/skills/kit-a'))
  await link(h.path('agents/skills/kit-a'), h.path('repo/.claude/skills/kit-a'))
  const kit: PackRef = {
    kind: 'skillssh',
    source: 'owner/kit',
    skills: [{ name: 'kit-a', path: h.path('agents/skills/kit-a') }]
  }
  const { remove, putBack } = deletion(h)
  const { id } = await remove(kit)
  await rm(h.path('repo'), { recursive: true })

  expect(await putBack(id)).toBe(t('skills.putBackSkipped', { projects: 'Shop' }))
  expect(await exists(h.path('agents/skills/kit-a/SKILL.md'))).toBe(true)
  expect((await lstat(h.path('claude/skills/kit-a'))).isSymbolicLink()).toBe(true)
  expect(await h.read('agents/.skill-lock.json')).toEqual(lock)
  expect(await exists(h.path('repo'))).toBe(false)
})

it('says nothing about projects when none was skipped', async () => {
  const h = home()
  await writeSkill(h.path('agents/skills/kit-a'), 'kit-a')
  const kit: PackRef = {
    kind: 'skillssh',
    source: 'owner/kit',
    skills: [{ name: 'kit-a', path: h.path('agents/skills/kit-a') }]
  }
  const { remove, putBack } = deletion(h)
  const { id } = await remove(kit)
  expect(await putBack(id)).toBeNull()
})

it('restores the other JSON files when one cannot be written, and a retry finishes it', async () => {
  const h = home()
  await writeSkill(h.path('claude/plugins/cache/market/mem/1.0.0/skills/recall'), 'recall')
  const registry = { plugins: { 'mem@market': [] } }
  await h.json('claude/plugins/installed_plugins.json', registry)
  await h.json('claude/settings.json', { enabledPlugins: { 'mem@market': true } })
  await h.json('sets/own/claude/plugins/installed_plugins.json', registry)
  const mem: PackRef = { kind: 'plugin', source: 'mem@market', skills: [] }
  const { remove, putBack } = deletion(h)
  const { id } = await remove(mem)
  await writeFile(h.path('sets/own/claude/plugins/installed_plugins.json'), '{ half written')

  await expect(putBack(id)).rejects.toThrow()
  expect(await h.read('claude/settings.json')).toEqual({ enabledPlugins: { 'mem@market': true } })
  expect(await h.read('claude/plugins/installed_plugins.json')).toEqual(registry)
  expect(await exists(h.path('claude/plugins/cache/market/mem/1.0.0'))).toBe(true)

  await h.json('sets/own/claude/plugins/installed_plugins.json', { plugins: {} })
  await putBack(id)
  expect(await h.read('sets/own/claude/plugins/installed_plugins.json')).toEqual(registry)
})

it('removes only the pack key from a CRLF settings file and puts the exact bytes back', async () => {
  const h = home()
  const text =
    '{\r\n  "model": "opus",\r\n  "enabledPlugins": {\r\n    "alpha@market": true,\r\n    "mem@market": true\r\n  }\r\n}\r\n'
  const file = await projectSettings(h, 'settings.json', text)
  const { remove, putBack } = deletion(h)

  const { id } = await remove({ kind: 'plugin', source: 'mem@market', skills: [] })
  expect(await readFile(file, 'utf8')).toBe(
    '{\r\n  "model": "opus",\r\n  "enabledPlugins": {\r\n    "alpha@market": true\r\n  }\r\n}\r\n'
  )

  await putBack(id)
  expect(await readFile(file, 'utf8')).toBe(text)
})

it('keeps big numbers and the order of integer-like keys in a lock file', async () => {
  const h = home()
  await writeSkill(h.path('agents/skills/foo'), 'foo')
  const text = `{\n  "version": 12345678901234567890,\n  "skills": {\n    "2": { "source": "owner/two" },\n    "foo": { "source": "owner/foo" },\n    "1": { "source": "owner/one" }\n  }\n}\n`
  await writeFile(h.path('agents/.skill-lock.json'), text)
  const foo: PackRef = {
    kind: 'skillssh',
    source: 'owner/foo',
    skills: [{ name: 'foo', path: h.path('agents/skills/foo') }]
  }
  const { remove, putBack } = deletion(h)

  const { id } = await remove(foo)
  expect(await readFile(h.path('agents/.skill-lock.json'), 'utf8')).toBe(
    `{\n  "version": 12345678901234567890,\n  "skills": {\n    "2": { "source": "owner/two" },\n    "1": { "source": "owner/one" }\n  }\n}\n`
  )

  await putBack(id)
  expect(await readFile(h.path('agents/.skill-lock.json'), 'utf8')).toBe(text)
})

it.each([
  ['in the order they were deleted', ['mem', 'kit']],
  ['in the reverse order', ['kit', 'mem']]
])(
  'puts two plugins deleted from one file back %s with the file byte for byte as it was',
  async (_name, order) => {
    const h = home()
    const text = `{\n  "version": 2,\n  "plugins": {\n    "mem@market": [1],\n    "kit@market": [2]\n  }\n}\n`
    await mkdir(h.path('claude/plugins'), { recursive: true })
    await writeFile(h.path('claude/plugins/installed_plugins.json'), text)
    const { remove, putBack } = deletion(h)
    const ids = new Map<string, string>()
    for (const name of ['mem', 'kit'])
      ids.set(name, (await remove({ kind: 'plugin', source: `${name}@market`, skills: [] })).id)

    for (const name of order) await putBack(ids.get(name) ?? '')
    expect(await readFile(h.path('claude/plugins/installed_plugins.json'), 'utf8')).toBe(text)
  }
)

it.each([
  ['emptied', '', '{\n  "enabledPlugins": { "mem@market": true }\n}\n'],
  [
    'without the group',
    '{\n  "extra": 1\n}\n',
    '{\n  "extra": 1,\n  "enabledPlugins": { "mem@market": true }\n}\n'
  ]
])(
  'puts a plugin back into a settings file that was %s after Delete',
  async (_name, changed, expected) => {
    const h = home()
    const file = await projectSettings(
      h,
      'settings.local.json',
      JSON.stringify({ enabledPlugins: { 'mem@market': true } }, null, 2)
    )
    const mem: PackRef = { kind: 'plugin', source: 'mem@market', skills: [] }
    const { remove, putBack } = deletion(h)

    const { id } = await remove(mem)
    await writeFile(file, changed)
    await putBack(id)

    expect(await readFile(file, 'utf8')).toBe(expected)
  }
)

it('refuses to put a plugin back when its section is no longer an object', async () => {
  const h = home()
  const file = await projectSettings(
    h,
    'settings.local.json',
    JSON.stringify({ enabledPlugins: { 'mem@market': true } })
  )
  const mem: PackRef = { kind: 'plugin', source: 'mem@market', skills: [] }
  const { remove, putBack } = deletion(h)

  const { id } = await remove(mem)
  await writeFile(file, '{"enabledPlugins":[]}')

  await expect(putBack(id)).rejects.toThrow(t('skills.putBackFileChanged', { path: file }))
})
