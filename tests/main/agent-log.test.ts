import { afterEach, expect, it, vi } from 'vitest'
import { renameSync, symlinkSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deleteGrokSession } from '../../src/main/grok/session-delete'
import { agentLogTarget, claudeHomes } from '../../src/main/agents/agent-log'
import { agentLogUnnamed } from '../../src/shared/sessions'
import { defaultState } from '../../src/main/store'
import { sessionOf } from '../fixtures/session'
import { t } from '../../src/renderer/src/strings/t'

vi.mock('electron', () => ({ app: { getPath: () => '/moly' } }))
const id = '12345678-1234-1234-1234-123456789abc'
const accountId = '22345678-1234-1234-1234-123456789abc'
const options = { claudeBase: '/base', codexBase: '/codex' }
afterEach(() => vi.unstubAllEnvs())
it('a Claude session names its history base, whatever account it is on now', () => {
  const state = defaultState()
  vi.stubEnv('MOLY_CLAUDE_BASE', '/base')
  state.aiAccounts = ['/a', '/b'].map((configDir, n) => ({
    id: String(n),
    vendor: 'claude',
    configDir,
    label: configDir,
    email: null,
    createdAt: ''
  }))
  const session = sessionOf('s', { acpSessionId: id, accountId: '1' })
  expect(agentLogTarget(state, session, options)).toEqual({
    agent: 'claude',
    id,
    historyBase: '/base'
  })
})
it('a Claude log is searched in the history base and every Claude account folder once', () => {
  expect(claudeHomes('/base', ['/base', '/a', '/b'])).toEqual([
    { dir: '/base', historyBase: '/base', account: false },
    { dir: '/a', historyBase: '/base', account: true },
    { dir: '/b', historyBase: '/base', account: true }
  ])
})
it("a Codex session names the CODEX_HOME it ran with: its account's, a removed account's folder by its id, or the default home", () => {
  const state = defaultState()
  state.aiAccounts.push({
    id: accountId,
    vendor: 'codex',
    configDir: '/known',
    label: 'known',
    email: null,
    createdAt: ''
  })
  const session = sessionOf('s', { agent: 'codex', acpSessionId: id })
  expect(agentLogTarget(state, session, options)).toMatchObject({ codexHome: '/codex' })
  session.accountId = accountId
  expect(agentLogTarget(state, session, options)).toMatchObject({ codexHome: '/known' })
  state.aiAccounts = []
  expect(agentLogTarget(state, session, options)).toMatchObject({
    codexHome: expect.stringContaining(`/codex/${accountId}`)
  })
})
it.each(['../x', '', '/tmp/x'])(
  'an ACP id or a removed account id that is not a UUID names no file: %s',
  (invalid) => {
    const state = defaultState()
    for (const session of [
      sessionOf('s', { acpSessionId: invalid }),
      sessionOf('s', { agent: 'codex', acpSessionId: id, accountId: invalid })
    ]) {
      expect(agentLogUnnamed(state, session)).toBe(true)
      expect(agentLogTarget(state, session, options)).toBeNull()
    }
  }
)
it('a session that never started has no agent log', () => {
  expect(agentLogTarget(defaultState(), sessionOf('s'), options)).toBeNull()
})
it("a Grok session's target is its account's sessions folder; a non-token id has none", () => {
  const state = defaultState()
  state.aiAccounts.push({
    id: accountId,
    vendor: 'grok',
    configDir: '/grok',
    label: 'g',
    email: null,
    createdAt: ''
  })
  const token = 'grok_session-01'
  const session = sessionOf('s', { agent: 'grok', acpSessionId: token, accountId })
  expect(agentLogTarget(state, session, options)).toEqual({
    agent: 'grok',
    id: token,
    grokHome: '/grok'
  })
  for (const invalid of ['../x', 'short', 'a/b/c/d/e/f/g/h'])
    expect(
      agentLogTarget(
        state,
        sessionOf('s', { agent: 'grok', acpSessionId: invalid, accountId }),
        options
      )
    ).toBeNull()
})
it("removing a Grok session deletes its entries in a fake sessions/ tree, keeps another session's, and reports a failed delete by path", async () => {
  const home = await mkdtemp(join(tmpdir(), 'grok-'))
  try {
    const sessions = join(home, 'sessions')
    const mine = 'grok_session-01'
    await mkdir(join(sessions, 'proj', `${mine}`), { recursive: true })
    await mkdir(join(sessions, 'proj', 'other-session-02'), { recursive: true })
    await writeFile(join(sessions, 'proj', `${mine}.json`), '{}')
    await writeFile(join(sessions, `${mine}.jsonl`), '{}')
    await writeFile(join(sessions, 'other-session-02.jsonl'), '{}')
    const deleted = vi.fn()
    await deleteGrokSession({ agent: 'grok', id: mine, grokHome: home }, { deleted })
    expect(deleted).toHaveBeenCalledTimes(3)
    expect(await readdir(sessions)).toEqual(['other-session-02.jsonl', 'proj'])
    expect(await readdir(join(sessions, 'proj'))).toEqual(['other-session-02'])
    await deleteGrokSession({ agent: 'grok', id: mine, grokHome: join(home, 'missing') }, {})
    await mkdir(join(sessions, mine))
    await writeFile(join(sessions, mine, 'f'), '')
    await chmod(sessions, 0o500)
    await expect(
      deleteGrokSession({ agent: 'grok', id: mine, grokHome: home }, {})
    ).rejects.toThrow(join(sessions, mine))
  } finally {
    await chmod(join(home, 'sessions'), 0o700).catch(() => undefined)
    await rm(home, { recursive: true, force: true })
  }
})

it('removing a Grok session keeps a session whose id starts with its id, and keeps and names an entry it cannot place', async () => {
  const home = await mkdtemp(join(tmpdir(), 'grok-'))
  try {
    const sessions = join(home, 'sessions')
    const mine = 'grok_session-01'
    const longer = `${mine}-extra`
    await mkdir(join(sessions, longer), { recursive: true })
    await writeFile(join(sessions, longer, 'turns.jsonl'), '{}')
    await writeFile(join(sessions, `${longer}.jsonl`), '{}')
    await mkdir(join(sessions, 'proj', longer), { recursive: true })
    await writeFile(join(sessions, 'proj', `${longer}.json`), '{}')
    await writeFile(join(sessions, `${mine}.jsonl`), '{}')
    await writeFile(join(sessions, `${mine}.jsonl.bak`), '{}')
    await writeFile(join(sessions, `${longer}.jsonl.bak`), '{}')
    const deleted = vi.fn()

    await expect(
      deleteGrokSession({ agent: 'grok', id: mine, grokHome: home }, { deleted })
    ).rejects.toThrow(
      t('errors.remove.grokUnknown', { paths: join(sessions, `${mine}.jsonl.bak`) })
    )

    expect(deleted).toHaveBeenCalledTimes(1)
    expect((await readdir(sessions)).sort()).toEqual(
      [`${longer}`, `${longer}.jsonl`, `${longer}.jsonl.bak`, `${mine}.jsonl.bak`, 'proj'].sort()
    )
    expect(await readdir(join(sessions, longer))).toEqual(['turns.jsonl'])
    expect((await readdir(join(sessions, 'proj'))).sort()).toEqual(
      [longer, `${longer}.json`].sort()
    )
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

it('removing a Grok session deletes nothing through a linked account folder, sessions folder or project folder', async () => {
  const root = await mkdtemp(join(tmpdir(), 'grok-'))
  try {
    const mine = 'grok_session-01'
    const outside = join(root, 'outside')
    await mkdir(join(outside, 'sessions', 'proj'), { recursive: true })
    await writeFile(join(outside, 'sessions', `${mine}.jsonl`), '{}')
    await writeFile(join(outside, 'sessions', 'proj', `${mine}.json`), '{}')
    await writeFile(join(outside, `${mine}.jsonl`), '{}')

    const linkedHome = join(root, 'linked-home')
    await symlink(outside, linkedHome)
    await expect(
      deleteGrokSession({ agent: 'grok', id: mine, grokHome: linkedHome }, {})
    ).rejects.toThrow(t('errors.remove.foreignLink', { path: linkedHome }))

    const home = join(root, 'home')
    await mkdir(home)
    await symlink(outside, join(home, 'sessions'))
    await expect(
      deleteGrokSession({ agent: 'grok', id: mine, grokHome: home }, {})
    ).rejects.toThrow(t('errors.remove.foreignLink', { path: join(home, 'sessions') }))

    expect((await readdir(outside)).sort()).toEqual([`${mine}.jsonl`, 'sessions'].sort())
    expect((await readdir(join(outside, 'sessions'))).sort()).toEqual([`${mine}.jsonl`, 'proj'])
    expect(await readdir(join(outside, 'sessions', 'proj'))).toEqual([`${mine}.json`])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('removing a Grok session stops when a scanned folder is swapped for a link during the removal', async () => {
  const root = await mkdtemp(join(tmpdir(), 'grok-'))
  try {
    const mine = 'grok_session-01'
    const home = join(root, 'home')
    const proj = join(home, 'sessions', 'proj')
    const outside = join(root, 'outside')
    await mkdir(outside)
    await writeFile(join(outside, `${mine}.json`), '{}')
    await mkdir(join(outside, mine))
    await mkdir(join(proj, mine), { recursive: true })
    await writeFile(join(proj, `${mine}.json`), '{}')
    let swapped = false
    const deleted = (): void => {
      if (swapped) return
      swapped = true
      renameSync(proj, join(home, 'sessions', 'moved'))
      symlinkSync(outside, proj)
    }

    await expect(
      deleteGrokSession({ agent: 'grok', id: mine, grokHome: home }, { deleted })
    ).rejects.toThrow(t('errors.remove.folderChanged', { path: proj }))

    expect(swapped).toBe(true)
    expect((await readdir(outside)).sort()).toEqual([mine, `${mine}.json`])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
