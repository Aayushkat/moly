import { mkdir, readFile, readdir, realpath, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { type TomlTable, TomlError, parse, stringify } from 'smol-toml'
import { t } from '../../renderer/src/strings/t'
import type { AccountKind } from '../../shared/types'
import { writeIfMissing } from '../config/fs-safe'
import { hasCode, unlessCode } from '../errno'
import { below, relativeInside, storedPath } from '../path-check'
import { paths } from '../paths'
import { platform } from '../platform'
import { writeAtomically } from '../atomic-write'
import { CannotLink, ensureShared, kindOf } from '../shared-link'

// Dotfiles (.claude.json, .credentials.json, locks) are skipped as well: they hold credentials
// and app state. Everything listed here, and ORGANIZATION_CACHE, belongs to one login.
const CLAUDE_RUNTIME_STATE = new Set([
  'backups',
  'debug',
  'file-history',
  'history.jsonl',
  'ide',
  'local',
  'mcp-needs-auth-cache.json',
  'paste-cache',
  'plans',
  'projects',
  'session-env',
  'sessions',
  'shell-snapshots',
  'state',
  'stats-cache.json',
  'statsig',
  'tasks',
  'telemetry',
  'todos',
  'transcripts'
])
const ORGANIZATION_CACHE = /^(policy-limits|remote-settings)\.json(\.|$)/
const CODEX_LINKED = ['AGENTS.md', 'plugins', 'prompts', 'skills']
const CLAUDE_IMPORT_LINE = '@~/.claude/CLAUDE.md\n'

export function accountDir(kind: AccountKind, id: string): string {
  return storedPath(join(paths.accountsRoot(), kind, id))
}

export async function provisionClaudeDir(
  configDir: string,
  base: string = paths.claudeBase(),
  home: string = homedir()
): Promise<void> {
  const importsBase = base === join(home, '.claude')
  for (const name of (await unlessCode('ENOENT', [], readdir(base))).sort()) {
    if (name.startsWith('.') || CLAUDE_RUNTIME_STATE.has(name) || ORGANIZATION_CACHE.test(name)) {
      continue
    }
    const info = await unlessCode('ENOENT', null, stat(join(base, name)))
    if (info?.isDirectory()) {
      await linkEntry(join(base, name), join(configDir, name))
    } else if (info?.isFile()) {
      const content =
        name === 'CLAUDE.md' && importsBase ? CLAUDE_IMPORT_LINE : await readFile(join(base, name))
      await writeIfMissing(configDir, name, content, info.mode)
    }
  }
}

export async function provisionCodexDir(
  codexHome: string,
  base: string = paths.codexBase(),
  opts?: { copyConfig: boolean }
): Promise<void> {
  for (const name of CODEX_LINKED) {
    if (await unlessCode('ENOENT', null, stat(join(base, name)))) {
      await linkEntry(join(base, name), join(codexHome, name))
    }
  }
  const hooks = await unlessCode('ENOENT', null, stat(join(base, 'hooks.json')))
  if (hooks) {
    const content = await readFile(join(base, 'hooks.json'))
    await writeIfMissing(codexHome, 'hooks.json', content, hooks.mode)
  }
  if (opts?.copyConfig) {
    const source = join(base, 'config.toml')
    const info = await unlessCode('ENOENT', null, stat(source))
    if (info) {
      const content = stringify(parseWithoutMcpServers(source, await readFile(source, 'utf8')))
      await writeIfMissing(codexHome, 'config.toml', content, info.mode)
    }
  }
  await mkdir(join(codexHome, 'rules'), { recursive: true })
  const rules = join(codexHome, 'rules', 'molylab.rules')
  if (platform === 'mac') await linkEntry(paths.codexRulesFile(), rules)
  else await copyRules(rules)
}

// Moly rewrites its rules file by rename at every start, which would break a hard link at once, so on
// Windows each account gets a fresh copy instead; with no rules file there is no copy, as a Mac link
// would lead nowhere.
async function copyRules(rules: string): Promise<void> {
  const text = await unlessCode('ENOENT', null, readFile(paths.codexRulesFile(), 'utf8'))
  if (text === null) await rm(rules, { force: true })
  else await writeAtomically(rules, text, 0o644)
}

// Only <kind>/<id> qualifies. `..` is normalized before symlinks are resolved so the checked path
// is the removed one, and rm runs on the real parent: a symlinked vendor folder cannot redirect it.
// rm unlinks symlinks instead of following them, so the shared base is never touched.
export async function removeUnusedAccountDir(dir: string): Promise<void> {
  const target = resolve(dir)
  const inside = relativeInside(target, paths.accountsRoot())
  if (inside === null || inside.split('/').length !== 2) {
    throw new Error(t('errors.accountFolderOutsideRoot'))
  }
  const parent = await unlessCode('ENOENT', null, realpath(dirname(target)))
  if (parent === null) return
  if (!below(parent, await realpath(paths.accountsRoot()))) {
    throw new Error(t('errors.accountFolderOutsideRoot'))
  }
  await rm(join(parent, basename(target)), { recursive: true, force: true })
}

// An entry that is not Moly's link, a link elsewhere included, is left as it is. One Windows cannot
// link stays out of the account, which still starts; history sharing then says why.
async function linkEntry(target: string, entry: string): Promise<void> {
  try {
    await ensureShared(target, entry, await kindOf(target))
  } catch (error) {
    if (!hasCode(error, 'EEXIST') && !(error instanceof CannotLink)) throw error
  }
}

// TomlError carries lines of the source, which may hold secrets, so only its position is reported
// and the error is not attached as the cause.
function parseWithoutMcpServers(path: string, source: string): TomlTable {
  try {
    const config = parse(source)
    delete config['mcp_servers']
    return config
  } catch (error) {
    if (!(error instanceof TomlError)) throw error
    // eslint-disable-next-line preserve-caught-error -- TomlError quotes the source, which may hold secrets.
    throw new Error(
      t('errors.codexConfigInvalid', { path, line: error.line, column: error.column })
    )
  }
}
