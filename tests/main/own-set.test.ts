import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { copyFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { provisionClaudeDir, provisionCodexDir } from '../../src/main/accounts/folders'
import {
  accountFollowsSet,
  createOwnConfigSet,
  linkAccountToSet,
  linksIntoSet
} from '../../src/main/config/own-set'
import { linkShared } from '../../src/main/shared-link'
import { within } from '../../src/main/path-check'
import { t } from '../../src/renderer/src/strings/t'
import type { AiAccount, Vendor } from '../../src/shared/types'
import { makeClaudeBase, makeCodexBase } from '../fixtures/config-fixtures'
import { onMac } from '../fixtures/platform'
import { expectMode, linkFolder } from '../fixtures/fs'

vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  return { ...fs, copyFile: vi.fn(fs.copyFile) }
})
const system = vi.hoisted(() => ({ platform: 'mac' as 'mac' | 'windows' }))
vi.mock('../../src/main/platform', () => ({
  get platform() {
    return system.platform
  }
}))
// The sandbox paths are POSIX paths, so containment keeps the Mac rules; only linking takes the Windows branch.
vi.mock('../../src/main/path-check', async (original) => {
  const rules = await import('../../src/shared/path-rules')
  return {
    ...(await original<typeof import('../../src/main/path-check')>()),
    within: (path: string, root: string) => rules.isWithin(path, root, 'mac')
  }
})

let root: string
let set: string
let agentsBase: string

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'moly-own-set-')))
  set = join(root, 'molylab', 'spaces', 's1', 'config')
  agentsBase = join(root, 'agents-base')
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

const json = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'))

const account = (vendor: Vendor, configDir: string): AiAccount => ({
  id: 'a1',
  vendor,
  label: 'Pet',
  configDir,
  email: null,
  createdAt: '2026-11-01T00:00:00.000Z'
})

const roots = (): { claude: string; codex: string } => ({
  claude: join(set, 'claude'),
  codex: join(set, 'codex')
})

function snapshot(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .sort()
    .map((rel) => {
      const info = lstatSync(join(dir, rel))
      return info.isSymbolicLink() ? `${rel} -> ${readlinkSync(join(dir, rel))}` : rel
    })
}

function linksUnder(dir: string, target: string): string[] {
  return readdirSync(dir).filter((name) => {
    const path = join(dir, name)
    if (!lstatSync(path).isSymbolicLink()) return false
    return within(existsSync(path) ? realpathSync(path) : readlinkSync(path), target)
  })
}

describe('createOwnConfigSet', () => {
  it('retries a skill interrupted after its first child without exposing a partial copy', async () => {
    const claudeBase = makeClaudeBase(root, { skills: { tidy: 'tidy skill' } })
    const codexBase = makeCodexBase(root)
    writeFileSync(join(claudeBase, 'skills', 'tidy', 'run.sh'), 'run skill', { mode: 0o755 })
    const skills = join(set, 'claude', 'skills')
    const destination = join(skills, 'tidy')
    const input = {
      root: set,
      from: 'base',
      claudeBase,
      codexBase,
      agentsBase
    } as const
    const failure = new Error('copy interrupted')
    const { copyFile: realCopyFile } =
      await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    vi.mocked(copyFile)
      .mockImplementationOnce(realCopyFile)
      .mockImplementationOnce(async (_from, to) => {
        expect(readFileSync(join(dirname(String(to)), 'SKILL.md'), 'utf8')).toBe('tidy skill')
        throw failure
      })

    await expect(createOwnConfigSet(input)).rejects.toThrow(failure)
    expect(existsSync(destination)).toBe(false)
    expect(readdirSync(skills)).toEqual([])

    await expect(createOwnConfigSet(input)).resolves.toEqual({ notes: [] })
    expect(readdirSync(skills)).toEqual(['tidy'])
    expect(readFileSync(join(destination, 'SKILL.md'), 'utf8')).toBe('tidy skill')
    expect(readFileSync(join(destination, 'run.sh'), 'utf8')).toBe('run skill')
    await expectMode(join(destination, 'run.sh'), 0o755)
  })

  it('empty set has the skeleton; plugins/cache links to base', async () => {
    const claudeBase = makeClaudeBase(root, { skills: { work: 'work skill' } })
    const codexBase = makeCodexBase(root)
    const result = await createOwnConfigSet({
      root: set,
      from: 'empty',
      claudeBase,
      codexBase,
      agentsBase
    })
    expect(result.notes).toEqual([])
    expect(readdirSync(join(set, 'claude', 'skills'))).toEqual([])
    expect(readdirSync(join(set, 'codex', 'skills'))).toEqual([])
    expect(readlinkSync(join(set, 'claude', 'plugins', 'cache'))).toBe(
      join(claudeBase, 'plugins', 'cache')
    )
    expect(json(join(set, 'claude', 'settings.json'))).toEqual({})
    expect(readFileSync(join(set, 'claude', 'CLAUDE.md'), 'utf8')).toBe('')
    expect(json(join(set, 'claude', 'plugins', 'installed_plugins.json'))).toEqual({
      version: 2,
      plugins: {}
    })
    expect(readFileSync(join(set, 'codex', 'AGENTS.md'), 'utf8')).toBe('')
    expect(existsSync(join(set, '.molylab-set.json'))).toBe(true)
  })

  it('from base copies skills, CLAUDE.md, settings without env/apiKeyHelper and the plugin registry, never login or history', async () => {
    const plugins = { version: 2, plugins: { 'p@market': [{ installPath: '/base/cache/p' }] } }
    const claudeBase = makeClaudeBase(root, {
      skills: { tidy: 'tidy skill' },
      settings: {
        env: { API_TOKEN: 'secret-value' },
        apiKeyHelper: '/bin/helper',
        enabledPlugins: { 'p@market': true },
        permissions: { allow: ['Bash(ls)'] }
      },
      claudeMd: 'house rules',
      plugins
    })
    writeFileSync(join(claudeBase, 'skills', 'tidy', 'run.sh'), '#!/bin/sh\necho hi\n', {
      mode: 0o755
    })
    const codexBase = makeCodexBase(root, { skills: { old: 'old skill' }, agentsMd: 'codex rules' })
    mkdirSync(join(agentsBase, 'skills', 'lint'), { recursive: true })
    writeFileSync(join(agentsBase, 'skills', 'lint', 'SKILL.md'), 'lint skill')

    const { notes } = await createOwnConfigSet({
      root: set,
      from: 'base',
      claudeBase,
      codexBase,
      agentsBase
    })

    const claude = join(set, 'claude')
    expect(readFileSync(join(claude, 'skills', 'tidy', 'SKILL.md'), 'utf8')).toBe('tidy skill')
    await expectMode(join(claude, 'skills', 'tidy', 'run.sh'), 0o755)
    expect(readFileSync(join(claude, 'CLAUDE.md'), 'utf8')).toBe('house rules')
    expect(json(join(claude, 'settings.json'))).toEqual({
      enabledPlugins: { 'p@market': true },
      permissions: { allow: ['Bash(ls)'] }
    })
    expect(readFileSync(join(claude, 'plugins', 'installed_plugins.json'), 'utf8')).toBe(
      JSON.stringify(plugins)
    )
    expect(readFileSync(join(claude, 'plugins', 'known_marketplaces.json'), 'utf8')).toBe(
      '{"market":{}}'
    )
    expect(readFileSync(join(set, 'codex', 'skills', 'lint', 'SKILL.md'), 'utf8')).toBe(
      'lint skill'
    )
    expect(readdirSync(join(set, 'codex', 'skills'))).toEqual(['lint'])
    expect(readFileSync(join(set, 'codex', 'AGENTS.md'), 'utf8')).toBe('codex rules')
    expect(readdirSync(claude).sort()).toEqual(['CLAUDE.md', 'plugins', 'settings.json', 'skills'])
    expect(readdirSync(join(set, 'codex')).sort()).toEqual(['AGENTS.md', 'skills'])
    expect(notes).toEqual([t('ownSet.droppedSettings', { keys: 'env, apiKeyHelper' })])
    expect(notes.join('\n')).not.toContain('secret-value')
  })

  it.runIf(onMac)(
    'a link escaping a skill is skipped and noted; an inner link is kept; a linked skill is copied as content',
    async () => {
      const claudeBase = makeClaudeBase(root, { skills: { tidy: 'tidy skill' } })
      const skill = join(claudeBase, 'skills', 'tidy')
      writeFileSync(join(root, 'outside.txt'), 'outside')
      symlinkSync(join(root, 'outside.txt'), join(skill, 'escape'))
      symlinkSync('SKILL.md', join(skill, 'alias.md'))
      const elsewhere = join(root, 'elsewhere-skill')
      mkdirSync(elsewhere)
      writeFileSync(join(elsewhere, 'SKILL.md'), 'linked skill')
      symlinkSync(elsewhere, join(claudeBase, 'skills', 'linked'))

      const { notes } = await createOwnConfigSet({
        root: set,
        from: 'base',
        claudeBase,
        codexBase: makeCodexBase(root),
        agentsBase
      })

      const copied = join(set, 'claude', 'skills')
      expect(lstatSync(join(copied, 'tidy', 'escape'), { throwIfNoEntry: false })).toBeUndefined()
      expect(readlinkSync(join(copied, 'tidy', 'alias.md'))).toBe('SKILL.md')
      expect(readFileSync(join(copied, 'tidy', 'alias.md'), 'utf8')).toBe('tidy skill')
      expect(lstatSync(join(copied, 'linked')).isDirectory()).toBe(true)
      expect(readFileSync(join(copied, 'linked', 'SKILL.md'), 'utf8')).toBe('linked skill')
      expect(notes).toEqual([t('ownSet.skippedEntry', { path: 'claude/skills/tidy/escape' })])
    }
  )

  it('on Windows an inner link of a skill is skipped and noted, since only a junction could stand for it', async () => {
    const claudeBase = makeClaudeBase(root, { skills: { tidy: 'tidy skill' } })
    const skill = join(claudeBase, 'skills', 'tidy')
    mkdirSync(join(skill, 'docs'))
    await linkFolder(join(skill, 'docs'), join(skill, 'manual'))
    system.platform = 'windows'
    try {
      const { notes } = await createOwnConfigSet({
        root: set,
        from: 'base',
        claudeBase,
        codexBase: makeCodexBase(root),
        agentsBase
      })
      const copied = join(set, 'claude', 'skills', 'tidy')
      expect(lstatSync(join(copied, 'manual'), { throwIfNoEntry: false })).toBeUndefined()
      expect(readFileSync(join(copied, 'SKILL.md'), 'utf8')).toBe('tidy skill')
      expect(notes).toEqual([t('ownSet.skippedEntry', { path: 'claude/skills/tidy/manual' })])
    } finally {
      system.platform = 'mac'
    }
  })

  it.runIf(onMac)(
    'skips a link loop, a locked folder and a file in place of a skills folder, each with a note',
    async () => {
      const claudeBase = makeClaudeBase(root, {
        skills: { tidy: 'tidy skill', locked: 'locked skill' }
      })
      const skills = join(claudeBase, 'skills')
      symlinkSync(join(skills, 'loop'), join(skills, 'loop'))
      symlinkSync('inner-loop', join(skills, 'tidy', 'inner-loop'))
      const lockedDir = join(skills, 'locked')
      chmodSync(lockedDir, 0o000)
      mkdirSync(agentsBase)
      writeFileSync(join(agentsBase, 'skills'), 'a file')

      try {
        const { notes } = await createOwnConfigSet({
          root: set,
          from: 'base',
          claudeBase,
          codexBase: makeCodexBase(root),
          agentsBase
        })

        expect(readFileSync(join(set, 'claude', 'skills', 'tidy', 'SKILL.md'), 'utf8')).toBe(
          'tidy skill'
        )
        expect(readdirSync(join(set, 'claude', 'skills')).sort()).toEqual(['tidy'])
        expect(readdirSync(join(set, 'codex', 'skills'))).toEqual([])
        expect(readdirSync(join(set, 'claude', 'skills', 'tidy'))).toEqual(['SKILL.md'])
        expect(notes).toEqual([
          t('ownSet.skippedEntry', { path: 'claude/skills/locked' }),
          t('ownSet.skippedEntry', { path: 'claude/skills/loop' }),
          t('ownSet.skippedEntry', { path: 'claude/skills/tidy/inner-loop' }),
          t('ownSet.skippedEntry', { path: 'codex/skills' })
        ])
      } finally {
        chmodSync(lockedDir, 0o755)
      }
    }
  )

  it('skips a skill whose SKILL.md cannot be read and copies the others', async () => {
    const claudeBase = makeClaudeBase(root, {
      skills: { tidy: 'tidy skill', locked: 'locked skill' }
    })
    const lockedFile = join(claudeBase, 'skills', 'locked', 'SKILL.md')
    chmodSync(lockedFile, 0o000)

    try {
      const { notes } = await createOwnConfigSet({
        root: set,
        from: 'base',
        claudeBase,
        codexBase: makeCodexBase(root),
        agentsBase
      })

      expect(readdirSync(join(set, 'claude', 'skills')).sort()).toEqual(['tidy'])
      expect(notes).toEqual([t('ownSet.skippedEntry', { path: 'claude/skills/locked' })])
    } finally {
      chmodSync(lockedFile, 0o644)
    }
  })

  it.runIf(onMac)('skips a skills folder that is itself a link loop', async () => {
    mkdirSync(agentsBase)
    symlinkSync(join(agentsBase, 'skills'), join(agentsBase, 'skills'))

    const { notes } = await createOwnConfigSet({
      root: set,
      from: 'base',
      claudeBase: makeClaudeBase(root, {}),
      codexBase: makeCodexBase(root),
      agentsBase
    })

    expect(notes).toEqual([t('ownSet.skippedEntry', { path: 'codex/skills' })])
  })

  it('fails instead of skipping when the own set cannot be written', async () => {
    const claudeBase = makeClaudeBase(root, { skills: { tidy: 'tidy skill' } })
    const target = join(set, 'claude', 'skills')
    mkdirSync(target, { recursive: true })
    writeFileSync(join(set, '.molylab-set.json'), '{}\n')
    chmodSync(target, 0o500)

    try {
      await expect(
        createOwnConfigSet({
          root: set,
          from: 'base',
          claudeBase,
          codexBase: makeCodexBase(root),
          agentsBase
        })
      ).rejects.toMatchObject({ code: 'EACCES' })
    } finally {
      chmodSync(target, 0o755)
    }
  })

  it('fails instead of skipping when copying into the own set is denied and the source is readable', async () => {
    const claudeBase = makeClaudeBase(root, { skills: { tidy: 'tidy skill' } })
    const denied = Object.assign(new Error('denied'), {
      code: 'EACCES',
      path: join(claudeBase, 'skills', 'tidy', 'SKILL.md'),
      dest: join(set, 'claude', 'skills', '.tidy.tmp', 'SKILL.md')
    })
    vi.mocked(copyFile).mockRejectedValueOnce(denied)

    await expect(
      createOwnConfigSet({
        root: set,
        from: 'base',
        claudeBase,
        codexBase: makeCodexBase(root),
        agentsBase
      })
    ).rejects.toBe(denied)
  })

  it('refuses a folder without the marker', async () => {
    mkdirSync(set, { recursive: true })
    writeFileSync(join(set, 'notes.txt'), 'mine')
    await expect(
      createOwnConfigSet({
        root: set,
        from: 'empty',
        claudeBase: makeClaudeBase(root),
        codexBase: makeCodexBase(root),
        agentsBase
      })
    ).rejects.toThrow(t('ownSet.folderExists', { path: set }))
    expect(readdirSync(set)).toEqual(['notes.txt'])
  })
})

describe('linkAccountToSet', () => {
  async function claudeAccountInSet(): Promise<{ dir: string; claudeBase: string }> {
    const claudeBase = makeClaudeBase(root, {
      skills: { work: 'work skill' },
      settings: { model: 'work' },
      claudeMd: 'work rules',
      plugins: { version: 2, plugins: {} }
    })
    const codexBase = makeCodexBase(root)
    await createOwnConfigSet({
      root: set,
      from: 'empty',
      claudeBase,
      codexBase,
      agentsBase
    })
    const dir = join(root, 'accounts', 'claude', 'a1')
    mkdirSync(dir, { recursive: true })
    await provisionClaudeDir(dir, claudeBase, root)
    writeFileSync(join(dir, '.claude.json'), '{"oauthAccount":{"x":1}}\n')
    return { dir, claudeBase }
  }

  const bases = (): { claude: string; codex: string } => ({
    claude: join(root, 'claude-base'),
    codex: join(root, 'codex-base')
  })

  it('RF4: an own-set account keeps no link into the base config dir', async () => {
    const { dir, claudeBase } = await claudeAccountInSet()
    const claudeJson = readFileSync(join(dir, '.claude.json'))
    expect(linksUnder(dir, claudeBase).sort()).toEqual(['agents', 'commands', 'plugins', 'skills'])

    const result = await linkAccountToSet(account('claude', dir), roots(), bases())

    for (const entry of ['skills', 'plugins', 'settings.json', 'CLAUDE.md']) {
      expect(readlinkSync(join(dir, entry))).toBe(join(set, 'claude', entry))
    }
    expect(existsSync(join(dir, 'agents'))).toBe(false)
    expect(existsSync(join(dir, 'commands'))).toBe(false)
    expect(linksUnder(dir, claudeBase)).toEqual([])
    const preserved = readdirSync(join(dir, '.molylab-preserved'))
    expect(preserved.map((name) => name.replace(/-\d{4}-\d\d-\d\dT.*$/, '')).sort()).toEqual([
      'CLAUDE.md',
      'settings.json'
    ])
    expect(result.preserved).toHaveLength(2)
    expect(readFileSync(join(dir, '.claude.json'))).toEqual(claudeJson)
  })

  it('codex: skills and AGENTS.md linked; hooks.json preserved; auth.json and config.toml unchanged', async () => {
    const codexBase = makeCodexBase(root, { skills: { lint: 'lint' }, agentsMd: 'work rules' })
    await createOwnConfigSet({
      root: set,
      from: 'empty',
      claudeBase: makeClaudeBase(root),
      codexBase,
      agentsBase
    })
    const dir = join(root, 'accounts', 'codex', 'a1')
    mkdirSync(dir, { recursive: true })
    await provisionCodexDir(dir, codexBase)
    writeFileSync(join(dir, 'auth.json'), '{"tokens":"t"}', { mode: 0o600 })
    writeFileSync(join(dir, 'config.toml'), 'model = "x"\n')

    expect(existsSync(join(dir, 'hooks.json'))).toBe(true)

    const result = await linkAccountToSet(account('codex', dir), roots(), bases())

    expect(readlinkSync(join(dir, 'skills'))).toBe(join(set, 'codex', 'skills'))
    expect(readlinkSync(join(dir, 'AGENTS.md'))).toBe(join(set, 'codex', 'AGENTS.md'))
    expect(existsSync(join(dir, 'prompts'))).toBe(false)
    expect(existsSync(join(dir, 'hooks.json'))).toBe(false)
    expect(result.preserved).toEqual([expect.stringMatching(/\/\.molylab-preserved\/hooks\.json-/)])
    expect(linksUnder(dir, codexBase)).toEqual([])
    expect(readFileSync(join(dir, 'auth.json'), 'utf8')).toBe('{"tokens":"t"}')
    expect(readFileSync(join(dir, 'config.toml'), 'utf8')).toBe('model = "x"\n')
  })

  it('refuses to link inside the base config dir', async () => {
    const claudeBase = makeClaudeBase(root)
    const inside = join(claudeBase, 'nested')
    mkdirSync(inside)
    for (const dir of [claudeBase, inside]) {
      await expect(linkAccountToSet(account('claude', dir), roots(), bases())).rejects.toThrow(
        t('ownSet.insideBase', { path: dir })
      )
    }
    expect(readdirSync(inside)).toEqual([])
  })

  it('on Windows, set files are hard links that count as linked and are found by the scans', async () => {
    system.platform = 'windows'
    try {
      const { dir, claudeBase } = await claudeAccountInSet()
      writeFileSync(join(claudeBase, 'statusline.sh'), 'echo base')
      await linkShared(join(claudeBase, 'statusline.sh'), join(dir, 'statusline.sh'), 'file')

      const result = await linkAccountToSet(account('claude', dir), roots(), bases())

      for (const name of ['settings.json', 'CLAUDE.md']) {
        const [entry, target] = [statSync(join(dir, name)), statSync(join(set, 'claude', name))]
        expect(lstatSync(join(dir, name)).isSymbolicLink()).toBe(false)
        expect([entry.dev, entry.ino]).toEqual([target.dev, target.ino])
      }
      expect(result.removed).toContain('statusline.sh')
      expect(readFileSync(join(claudeBase, 'statusline.sh'), 'utf8')).toBe('echo base')
      expect(await accountFollowsSet(account('claude', dir), roots(), bases())).toBe(true)
      expect((await linksIntoSet(account('claude', dir), set)).sort()).toEqual([
        'CLAUDE.md',
        'plugins',
        'settings.json',
        'skills'
      ])
    } finally {
      system.platform = 'mac'
    }
  })

  it('a second run changes nothing', async () => {
    const { dir } = await claudeAccountInSet()
    await linkAccountToSet(account('claude', dir), roots(), bases())
    const before = snapshot(dir)
    const again = await linkAccountToSet(account('claude', dir), roots(), bases())
    expect(again).toEqual({ linked: [], removed: [], preserved: [] })
    expect(snapshot(dir)).toEqual(before)
  })
})
