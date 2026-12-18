import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { ControlledAgent } from '../fixtures/controlled-agent'
import { SELF_CHECKS } from '../../src/main/selfcheck/checks'
import { defaultState } from '../../src/main/store'
import { git } from '../../src/main/git'

vi.mock('../../src/main/agents/acp-session', () => ({ AcpSession: ControlledAgent }))
vi.mock('../../src/main/launch', async (original) => ({
  ...(await original<typeof import('../../src/main/launch')>()),
  prepareSessionLaunch: async () => ({}),
  buildSessionLaunch: () => ({ env: {}, claudeOptions: {}, mcpServers: [] })
}))
vi.mock('../../src/main/agents/shell-path', () => ({ resolveShellEnv: async () => process.env }))
vi.mock('../../src/main/agents/adapters', async (original) => ({
  ...(await original<typeof import('../../src/main/agents/adapters')>()),
  findCliOnPath: async () => ({ command: 'fake', args: [] })
}))
afterEach(() => vi.restoreAllMocks())

it.each(['peer-refused', 'identity-env', 'limit-event'])(
  '%s reaches its adapter with a committed probe repository',
  async (id) => {
    const root = await mkdtemp(join(tmpdir(), 'moly-probe-repo-'))
    const state = defaultState()
    state.aiAccounts.push({
      id: 'a',
      vendor: 'claude',
      label: 'Test',
      configDir: root,
      email: null,
      createdAt: ''
    })
    state.spaces[0].identity.claudeAccountIds = ['a']
    const reached = new Error('adapter reached')
    const spawn = vi.spyOn(ControlledAgent, 'spawn').mockImplementation(async ({ cwd }) => {
      await expect(
        git(cwd, ['rev-parse', '--verify', 'HEAD^{commit}'], process.env)
      ).resolves.toMatch(/^[a-f0-9]{40}\n$/)
      throw reached
    })
    try {
      const check = SELF_CHECKS.find((check) => check.id === id)
      if (!check) throw new Error('Missing probe')
      await expect(check.run({ pathValue: '', tmpRoot: root, state: () => state })).rejects.toBe(
        reached
      )
      expect(spawn).toHaveBeenCalledOnce()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }
)
