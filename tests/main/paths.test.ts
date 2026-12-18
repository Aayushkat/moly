import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { paths } from '../../src/main/paths'

const app = vi.hoisted(() => ({ isPackaged: false, getPath: () => '/app/data' }))
vi.mock('electron', () => ({ app }))
afterEach(() => {
  vi.unstubAllEnvs()
  app.isPackaged = false
})

const homePaths = (): string[] => [
  paths.codexRulesFile(),
  paths.codexWrapper(),
  paths.noPrompt(),
  paths.noBrowser(),
  paths.shimsDir(),
  paths.gitHooksDir(),
  paths.managedGitConfig(),
  paths.skillsLibrary(),
  paths.spacesRoot(),
  paths.strictHome('pet')
]

it('an unpackaged run keeps its wiring, skills, spaces and strict homes under its own user-data folder', () => {
  vi.stubEnv('MOLY_HOME', '')
  vi.stubEnv('MOLY_USER_DATA', '')
  for (const path of homePaths()) expect(path.startsWith('/app/data/moly-home/')).toBe(true)
})

it('the installed Moly keeps them under ~/molylab', () => {
  vi.stubEnv('MOLY_HOME', '')
  app.isPackaged = true
  for (const path of homePaths())
    expect(path.startsWith(join(homedir(), 'molylab') + '/')).toBe(true)
})

it.each([false, true])('MOLY_HOME roots them when packaged is %s', (packaged) => {
  vi.stubEnv('MOLY_HOME', '/elsewhere/moly')
  app.isPackaged = packaged
  for (const path of homePaths()) expect(path.startsWith('/elsewhere/moly/')).toBe(true)
})

it('resolves relative environment overrides to absolute paths', () => {
  vi.stubEnv('MOLY_USER_DATA', './data')
  vi.stubEnv('MOLY_WORKTREE_ROOT', '../worktrees')
  expect(paths.userData()).toBe(resolve('data'))
  expect(paths.stateFile()).toBe(resolve('data/state.json'))
  expect(paths.probeCwd()).toBe(resolve('data/probe-cwd'))
  expect(paths.worktreeRoot()).toBe(resolve('../worktrees'))
})

it('puts accounts and the shared config bases under the home folder unless overridden', () => {
  vi.stubEnv('MOLY_ACCOUNTS_ROOT', '')
  vi.stubEnv('MOLY_CLAUDE_BASE', '')
  vi.stubEnv('MOLY_CODEX_BASE', '')
  vi.stubEnv('MOLY_AGENTS_BASE', '')
  vi.stubEnv('CLAUDE_CONFIG_DIR', '/profiles/other')
  expect(paths.accountsRoot()).toBe(join(homedir(), 'molylab', 'accounts'))
  expect(paths.claudeBase()).toBe(join(homedir(), '.claude'))
  expect(paths.codexBase()).toBe(join(homedir(), '.codex'))
  expect(paths.agentsBase()).toBe(join(homedir(), '.agents'))

  vi.stubEnv('MOLY_ACCOUNTS_ROOT', './accounts')
  vi.stubEnv('MOLY_CLAUDE_BASE', './claude')
  vi.stubEnv('MOLY_CODEX_BASE', './codex')
  vi.stubEnv('MOLY_AGENTS_BASE', './agents')
  expect(paths.accountsRoot()).toBe(resolve('accounts'))
  expect(paths.claudeBase()).toBe(resolve('claude'))
  expect(paths.codexBase()).toBe(resolve('codex'))
  expect(paths.agentsBase()).toBe(resolve('agents'))
})
