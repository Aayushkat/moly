import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  readlink,
  realpath,
  rm,
  symlink,
  writeFile
} from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse } from 'smol-toml'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  accountDir,
  provisionClaudeDir,
  provisionCodexDir,
  removeUnusedAccountDir
} from '../../src/main/accounts/folders'
import { paths } from '../../src/main/paths'
import { t } from '../../src/renderer/src/strings/t'

vi.mock('electron', () => ({ app: { getPath: () => '/app/data' } }))
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>()
  return { ...actual, realpath: vi.fn(actual.realpath) }
})
const system = vi.hoisted(() => ({ platform: 'mac' as 'mac' | 'windows' }))
vi.mock('../../src/main/platform', () => ({
  get platform() {
    return system.platform
  }
}))

let sandbox: string
let home: string
let claudeBase: string
let codexBase: string
let accountsRoot: string

async function put(file: string, content: string): Promise<void> {
  await mkdir(join(file, '..'), { recursive: true })
  await writeFile(file, content)
}

async function exists(path: string): Promise<boolean> {
  return lstat(path).then(
    () => true,
    () => false
  )
}

async function newAccountDir(kind: 'claude' | 'codex', id: string): Promise<string> {
  const dir = accountDir(kind, id)
  await mkdir(dir, { recursive: true })
  return dir
}

async function snapshot(dir: string): Promise<Record<string, string>> {
  const entries: Record<string, string> = {}
  for (const name of (await readdir(dir)).sort()) {
    const path = join(dir, name)
    entries[name] = (await lstat(path)).isSymbolicLink()
      ? `-> ${await readlink(path)}`
      : (await lstat(path)).isDirectory()
        ? 'dir'
        : await readFile(path, 'utf8')
  }
  return entries
}

beforeEach(async () => {
  sandbox = await mkdtemp(join(tmpdir(), 'moly-folders-'))
  home = join(sandbox, 'home')
  claudeBase = join(home, '.claude')
  codexBase = join(home, '.codex')
  accountsRoot = join(sandbox, 'accounts')
  await mkdir(claudeBase, { recursive: true })
  await mkdir(codexBase, { recursive: true })
  vi.stubEnv('MOLY_ACCOUNTS_ROOT', accountsRoot)
  vi.stubEnv('MOLY_CLAUDE_BASE', claudeBase)
  vi.stubEnv('MOLY_CODEX_BASE', codexBase)
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(sandbox, { recursive: true, force: true })
})

describe('accountDir', () => {
  it('is absolute, NFC, under MOLY_ACCOUNTS_ROOT, without a trailing slash', () => {
    vi.stubEnv('MOLY_ACCOUNTS_ROOT', `${join(sandbox, 'Café')}/`)

    const dir = accountDir('claude', 'a1')

    expect(dir).toBe(join(sandbox, 'Café', 'claude', 'a1'))
    expect(accountDir('github', 'é')).toBe(join(sandbox, 'Café', 'github', 'é'))
  })
})

describe('provisionClaudeDir', () => {
  it('links skills, plugins and agents, copies keybindings.json, skips projects, sessions, history.jsonl and .claude.json', async () => {
    await put(join(claudeBase, 'skills/s/SKILL.md'), 'skill')
    await put(join(claudeBase, 'plugins/installed.json'), '{}')
    await put(join(claudeBase, 'agents/a.md'), 'agent')
    await put(join(claudeBase, 'keybindings.json'), '{"bindings":[]}')
    await put(join(claudeBase, 'projects/p/chat.jsonl'), 'history')
    await put(join(claudeBase, 'sessions/s.json'), 'session')
    await put(join(claudeBase, 'history.jsonl'), 'prompts')
    await put(join(claudeBase, '.claude.json'), '{"mcpServers":{}}')
    await put(join(claudeBase, '.credentials.json'), '{"token":"tok-1"}')
    const dir = await newAccountDir('claude', 'a1')

    await provisionClaudeDir(dir, claudeBase, home)

    expect(await snapshot(dir)).toEqual({
      agents: `-> ${join(claudeBase, 'agents')}`,
      plugins: `-> ${join(claudeBase, 'plugins')}`,
      skills: `-> ${join(claudeBase, 'skills')}`,
      'keybindings.json': '{"bindings":[]}'
    })
    expect(await readFile(join(dir, 'skills/s/SKILL.md'), 'utf8')).toBe('skill')
  })

  it('skips organization caches and the state folder but still copies settings.json', async () => {
    await put(join(claudeBase, 'settings.json'), '{}')
    await put(join(claudeBase, 'policy-limits.json'), '{}')
    await put(join(claudeBase, 'policy-limits.json.stamp.json'), '{}')
    await put(join(claudeBase, 'remote-settings.json'), '{}')
    await put(join(claudeBase, 'remote-settings.json.synced-at'), '1')
    await put(join(claudeBase, 'state/mcp-discover-verdicts.json'), '{}')
    const dir = await newAccountDir('claude', 'a1')

    await provisionClaudeDir(dir, claudeBase, home)

    expect(await readdir(dir)).toEqual(['settings.json'])
  })

  it('writes CLAUDE.md as the import line when the base is <home>/.claude and as a copy otherwise', async () => {
    await put(join(claudeBase, 'CLAUDE.md'), 'rules')
    const otherBase = join(sandbox, 'other-base')
    await put(join(otherBase, 'CLAUDE.md'), 'other rules')
    const imported = await newAccountDir('claude', 'a1')
    const copied = await newAccountDir('claude', 'a2')

    await provisionClaudeDir(imported, claudeBase, home)
    await provisionClaudeDir(copied, otherBase, home)

    expect(await readFile(join(imported, 'CLAUDE.md'), 'utf8')).toBe('@~/.claude/CLAUDE.md\n')
    expect(await readFile(join(copied, 'CLAUDE.md'), 'utf8')).toBe('other rules')
  })

  it('copies settings.json when missing and keeps an edited account copy after the base changed', async () => {
    await put(join(claudeBase, 'settings.json'), '{"model":"base-1"}')
    const dir = await newAccountDir('claude', 'a1')

    await provisionClaudeDir(dir, claudeBase, home)
    expect(await readFile(join(dir, 'settings.json'), 'utf8')).toBe('{"model":"base-1"}')

    await writeFile(join(dir, 'settings.json'), '{"model":"account"}')
    await writeFile(join(claudeBase, 'settings.json'), '{"model":"base-2"}')
    await provisionClaudeDir(dir, claudeBase, home)

    expect(await readFile(join(dir, 'settings.json'), 'utf8')).toBe('{"model":"account"}')
  })

  it('changes nothing on a second run and preserves an existing real directory', async () => {
    await put(join(claudeBase, 'skills/s/SKILL.md'), 'skill')
    await put(join(claudeBase, 'agents/a.md'), 'base agent')
    await put(join(claudeBase, 'keybindings.json'), '{}')
    const dir = await newAccountDir('claude', 'a1')
    await put(join(dir, 'agents/own.md'), 'own agent')

    await provisionClaudeDir(dir, claudeBase, home)
    const afterFirst = await snapshot(dir)
    await provisionClaudeDir(dir, claudeBase, home)

    expect(await snapshot(dir)).toEqual(afterFirst)
    expect(await readdir(join(dir, 'agents'))).toEqual(['own.md'])
  })

  it('provisions nothing when the Claude base folder does not exist', async () => {
    const dir = await newAccountDir('claude', 'a1')

    await provisionClaudeDir(dir, join(sandbox, 'absent'), home)

    expect(await readdir(dir)).toEqual([])
  })
})

describe('provisionCodexDir', () => {
  it('links rules/molylab.rules and preserves existing rules without changing the base', async () => {
    await put(join(codexBase, 'rules/default.rules'), 'base rules')
    const before = await snapshot(codexBase)
    const dir = await newAccountDir('codex', 'a1')
    await put(join(dir, 'rules/default.rules'), 'own rules')

    await provisionCodexDir(dir, codexBase)
    await provisionCodexDir(dir, codexBase)

    expect(await readlink(join(dir, 'rules/molylab.rules'))).toBe(
      join(homedir(), 'molylab/guards/codex.rules')
    )
    expect(await readFile(join(dir, 'rules/default.rules'), 'utf8')).toBe('own rules')
    expect(await snapshot(codexBase)).toEqual(before)
    expect(await readdir(join(codexBase, 'rules'))).toEqual(['default.rules'])
  })

  it.each(['mac', 'windows'] as const)(
    "on %s, rules/molylab.rules holds Moly's rules file: a link on mac, a copy on windows",
    async (platform) => {
      const rules = join(sandbox, 'codex.rules')
      await put(rules, 'prefix_rule()')
      vi.spyOn(paths, 'codexRulesFile').mockReturnValue(rules)
      system.platform = platform
      try {
        const dir = await newAccountDir('codex', 'a1')
        await provisionCodexDir(dir, codexBase)
        const entry = await lstat(join(dir, 'rules/molylab.rules'))
        expect(entry.isSymbolicLink()).toBe(platform === 'mac')
        expect(await readFile(join(dir, 'rules/molylab.rules'), 'utf8')).toBe('prefix_rule()')
      } finally {
        system.platform = 'mac'
        vi.restoreAllMocks()
      }
    }
  )

  it('on windows, a missing rules file leaves no stale copy behind', async () => {
    const rules = join(sandbox, 'codex.rules')
    await put(rules, 'old rules')
    vi.spyOn(paths, 'codexRulesFile').mockReturnValue(rules)
    system.platform = 'windows'
    try {
      const dir = await newAccountDir('codex', 'a1')
      await provisionCodexDir(dir, codexBase)
      await rm(rules)
      await provisionCodexDir(dir, codexBase)
      expect(await exists(join(dir, 'rules/molylab.rules'))).toBe(false)
    } finally {
      system.platform = 'mac'
      vi.restoreAllMocks()
    }
  })

  it('on windows, an accounts folder on a network drive is provisioned without shared entries', async () => {
    await put(join(codexBase, 'skills/s/SKILL.md'), 'skill')
    const dir = await newAccountDir('codex', 'a1')
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    vi.mocked(realpath).mockImplementation(async (path) =>
      path === dir ? '\\\\server\\share\\a1' : actual.realpath(path)
    )
    system.platform = 'windows'
    try {
      await provisionCodexDir(dir, codexBase)
      expect(await exists(join(dir, 'skills'))).toBe(false)
    } finally {
      system.platform = 'mac'
      vi.mocked(realpath).mockImplementation(actual.realpath)
    }
  })

  it('copies config.toml without [mcp_servers.linear] and keeps model = "gpt-test"', async () => {
    await put(
      join(codexBase, 'config.toml'),
      [
        'model = "gpt-test"',
        '',
        '[mcp_servers.linear]',
        'command = "linear-mcp"',
        '',
        '[mcp_servers.other]',
        'url = "https://mcp.example.test"',
        '',
        '[projects."/work/repo"]',
        'trust_level = "trusted"',
        ''
      ].join('\n')
    )
    const dir = await newAccountDir('codex', 'a1')

    await provisionCodexDir(dir, codexBase, { copyConfig: true })

    const config = parse(await readFile(join(dir, 'config.toml'), 'utf8'))
    expect(config).toEqual({
      model: 'gpt-test',
      projects: { '/work/repo': { trust_level: 'trusted' } }
    })
  })

  it('reports an invalid base config.toml by position only and writes nothing', async () => {
    await put(join(codexBase, 'config.toml'), 'token = "tok-1"\n[broken\n')
    const dir = await newAccountDir('codex', 'a1')

    const failure = await provisionCodexDir(dir, codexBase, { copyConfig: true }).catch(
      (error: Error) => error
    )

    expect(failure).toBeInstanceOf(Error)
    expect((failure as Error).message).toBe(
      t('errors.codexConfigInvalid', { path: join(codexBase, 'config.toml'), line: 2, column: 8 })
    )
    expect((failure as Error).message).not.toContain('tok-1')
    expect(await readdir(dir)).toEqual([])
  })

  it('links AGENTS.md, skills and prompts when present, copies hooks.json and writes no config.toml without copyConfig', async () => {
    await put(join(codexBase, 'AGENTS.md'), 'rules')
    await put(join(codexBase, 'skills/s/SKILL.md'), 'skill')
    await put(join(codexBase, 'prompts/p.md'), 'prompt')
    await put(join(codexBase, 'hooks.json'), '{}')
    await put(join(codexBase, 'config.toml'), 'model = "gpt-test"\n')
    await put(join(codexBase, 'auth.json'), '{"token":"tok-1"}')
    const dir = await newAccountDir('codex', 'a1')

    await provisionCodexDir(dir, codexBase)

    expect(await snapshot(dir)).toEqual({
      'AGENTS.md': `-> ${join(codexBase, 'AGENTS.md')}`,
      skills: `-> ${join(codexBase, 'skills')}`,
      prompts: `-> ${join(codexBase, 'prompts')}`,
      'hooks.json': '{}',
      rules: 'dir'
    })
  })
})

describe('removeUnusedAccountDir', () => {
  it('refuses a symlinked vendor folder outside the real accounts root', async () => {
    const outside = `${accountsRoot}-outside`
    const victim = join(outside, 'victim')
    await put(join(victim, 'keep.txt'), 'keep')
    await mkdir(accountsRoot)
    await symlink(outside, join(accountsRoot, 'claude'))

    await expect(removeUnusedAccountDir(join(accountsRoot, 'claude', 'victim'))).rejects.toThrow(
      t('errors.accountFolderOutsideRoot')
    )

    expect(await readFile(join(victim, 'keep.txt'), 'utf8')).toBe('keep')
    expect(await readlink(join(accountsRoot, 'claude'))).toBe(outside)
  })

  it('removes an account inside a symlinked accounts root', async () => {
    const realRoot = join(sandbox, 'real-accounts')
    await mkdir(realRoot)
    await symlink(realRoot, accountsRoot)
    const dir = await newAccountDir('claude', 'a1')

    await removeUnusedAccountDir(dir)

    expect(await exists(join(realRoot, 'claude', 'a1'))).toBe(false)
    expect(await readlink(accountsRoot)).toBe(realRoot)
  })

  it('does nothing when the account folder or its parents are already absent', async () => {
    const dir = accountDir('claude', 'a1')
    await removeUnusedAccountDir(dir)
    await mkdir(join(accountsRoot, 'claude'), { recursive: true })
    await removeUnusedAccountDir(dir)
    await mkdir(dir)
    await removeUnusedAccountDir(dir)

    expect(await exists(dir)).toBe(false)
  })

  it('deletes the folder but not the targets of its symlinks', async () => {
    await put(join(claudeBase, 'skills/s/SKILL.md'), 'skill')
    const dir = await newAccountDir('claude', 'a1')
    await provisionClaudeDir(dir, claudeBase, home)
    await put(join(dir, 'own.json'), '{}')

    await removeUnusedAccountDir(dir)

    expect(await exists(dir)).toBe(false)
    expect(await readFile(join(claudeBase, 'skills/s/SKILL.md'), 'utf8')).toBe('skill')
  })

  it('removes the folder it checked, not the one a ".." after a symlink leads to', async () => {
    await put(join(claudeBase, 'skills/s/SKILL.md'), 'skill')
    const dir = await newAccountDir('claude', 'a1')
    await provisionClaudeDir(dir, claudeBase, home)
    const checked = await newAccountDir('claude', 'a2')
    const decoy = join(home, 'a2')
    await mkdir(decoy)

    await removeUnusedAccountDir(`${dir}/skills/../../a2`)

    expect(await exists(checked)).toBe(false)
    expect(await exists(decoy)).toBe(true)
  })

  it('removes the folder of accountDir when the accounts root is spelled in NFD', async () => {
    vi.stubEnv('MOLY_ACCOUNTS_ROOT', join(sandbox, 'Cafe\u0301'))
    const dir = await newAccountDir('claude', 'a1')

    await removeUnusedAccountDir(dir)

    expect(await exists(dir)).toBe(false)
  })

  it('refuses a path outside the accounts folder and anything but a <kind>/<id> folder', async () => {
    const outside = [
      join(sandbox, 'elsewhere'),
      `${accountsRoot}-old`,
      join(accountsRoot, '..', 'elsewhere'),
      accountsRoot,
      accountDir('claude', ''),
      join(accountDir('claude', 'a1'), 'skills')
    ]
    for (const path of outside) await mkdir(path, { recursive: true })

    for (const path of outside) {
      await expect(removeUnusedAccountDir(path)).rejects.toThrow(
        t('errors.accountFolderOutsideRoot')
      )
      expect(await exists(path)).toBe(true)
    }
  })
})
