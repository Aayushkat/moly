import {
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  symlink,
  writeFile
} from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  SkillAgentTools,
  skillRequestSchema,
  SKILL_REQUEST_TTL_MS
} from '../../src/main/skills/agent-tools'
import { placementService } from '../../src/main/skills/placement-service'
import { addSkills } from '../../src/main/skills/import-skills'
import { readSkillActivity } from '../../src/main/skills/activity'
import { paths } from '../../src/main/paths'
import { defaultState } from '../../src/main/store'
import { sessionOf, taskOf } from '../fixtures/session'
import type { MolyEvent, SkillRequest } from '../../src/shared/types'
import { MolylabMcp, type MolylabContext } from '../../src/main/comms/molylab-mcp'
import { en } from '../../src/renderer/src/strings/en'
import { setLanguage, t } from '../../src/renderer/src/strings/t'
import { RU_MARK } from '../fixtures/rewritten-ru'
import * as libraryIndex from '../../src/main/skills/library-index'
import * as placementState from '../../src/main/skills/placement-state'
import { placeSkill } from '../../src/main/skills/placement'
import * as fsSafe from '../../src/main/config/fs-safe'
import * as git from '../../src/main/skills/sources/git'
import { parsePayload } from '../../src/main/ipc-payload'
import { normalizeState } from '../../src/main/store'
import { tempRoot, skillMarkdown } from '../fixtures/skills'

vi.mock('../../src/renderer/src/strings/ru', async () => ({
  ru: (await import('../fixtures/rewritten-ru')).rewrittenRu()
}))
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>()
  return { ...actual, rename: vi.fn(actual.rename) }
})

vi.mock('electron', () => ({ app: { getPath: () => '/unused' } }))
let root: string
let state = defaultState()
let tools: SkillAgentTools
const events: MolyEvent[] = []
const deliver = vi.fn<(id: string, text: string) => Promise<void>>(async () => {})
const cardWaiters = new Set<(value: SkillRequest) => void>()
const ctx: MolylabContext = {
  callerSessionId: 'session',
  spaceId: 'own',
  linear: false,
  jira: false
}
const env = async (): Promise<NodeJS.ProcessEnv> => ({})
beforeEach(async () => {
  root = tempRoot('skill-agent')
  vi.stubEnv('MOLY_HOME', root)
  state = defaultState()
  state.spaces = [
    { ...state.spaces[0], id: 'own', configMode: 'own', ownConfigDir: join(root, 'own') }
  ]
  state.projects = [
    {
      id: 'project',
      spaceId: 'own',
      name: 'Project',
      slug: 'project',
      repoPath: join(root, 'repo'),
      secrets: [],
      overrides: {}
    }
  ]
  state.tasks = [taskOf('task', { projectId: 'project' })]
  state.sessions = [sessionOf('session', { taskId: 'task', status: 'running' })]
  events.length = 0
  deliver.mockClear()
  const skills = placementService(
    () => state,
    env,
    () => {}
  )
  tools = new SkillAgentTools({
    state: () => state,
    skills,
    env,
    deliver,
    emit: (event) => {
      events.push(event)
      if (event.type === 'skill-requests' && event.requests[0]) {
        for (const ready of cardWaiters) ready(event.requests[0])
        cardWaiters.clear()
      }
    }
  })
  const source = join(root, 'source')
  await mkdir(source)
  await writeFile(
    join(source, 'SKILL.md'),
    skillMarkdown('alpha', 'Review changes', 'Read this first.')
  )
  await addSkills(paths.skillsLibrary(), { kind: 'folder', location: source }, ['alpha'], [], {})
})
afterEach(async () => {
  tools.dispose()
  await tools.drain()
  cardWaiters.clear()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.mocked(rename).mockReset()
  vi.unstubAllEnvs()
})
async function card(): Promise<SkillRequest> {
  if (tools.pending()[0]) return tools.pending()[0]
  return new Promise((resolve) => cardWaiters.add(resolve))
}
it('registers exactly the three skill tools and gates discovery and calls for Off, Look only and Ask me', async () => {
  const registered = new Map<string, { available: (ctx: MolylabContext) => boolean }>()
  const mcp: Pick<MolylabMcp, 'registerTool'> = {
    registerTool: (name, _shape, _run, _description, options) => {
      registered.set(name, { available: options?.available ?? (() => true) })
    }
  }
  tools.register(mcp)
  expect([...registered.keys()]).toEqual(['list_skills', 'skill_status', 'request_skill'])
  expect([...registered.values()].every((tool) => tool.available(ctx))).toBe(true)
  state.settings.skillAgentAccess = 'read'
  expect(registered.get('list_skills')?.available(ctx)).toBe(true)
  expect(registered.get('request_skill')?.available(ctx)).toBe(false)
  await expect(tools.request(ctx, { name: 'alpha', target: 'space' })).rejects.toThrow('available')
  state.settings.skillAgentAccess = 'off'
  expect([...registered.values()].every((tool) => !tool.available(ctx))).toBe(true)
  await expect(tools.list(ctx)).rejects.toThrow('available')
  await expect(tools.status(ctx, 'alpha')).rejects.toThrow('available')
})
it('lists source and tags and reports placement states only for this session’s space and project', async () => {
  expect(await tools.list(ctx)).toEqual([
    { name: 'alpha', description: 'Review changes', tags: [], source: { kind: 'folder' } }
  ])
  const request = tools.request(ctx, { name: 'alpha', target: 'space' })
  const pending = await card()
  expect(pending).toMatchObject({
    name: 'alpha',
    sessionId: 'session',
    targetId: 'space:own:claude',
    markdown: expect.stringContaining('Read this first.')
  })
  expect(events).toContainEqual({ type: 'skill-requests', requests: [pending] })
  await tools.resolve(pending.id, true)
  await request
  const result = await tools.status(ctx, 'alpha')
  expect(result).toContainEqual({ target: 'space', vendor: 'claude', state: 'current' })
  expect(result).toContainEqual({ target: 'project', vendor: 'codex', state: 'absent' })
  expect(JSON.stringify(result)).not.toMatch(/base|skillsDir|repoPath|account|limit/i)
})
it('requests and reports a Grok session’s own space target', async () => {
  state.sessions[0].agent = 'grok'
  state.spaces[0].configMode = 'shared'
  expect(await tools.status(ctx, 'alpha')).toContainEqual({
    target: 'space',
    vendor: 'grok',
    state: 'absent'
  })
  const request = tools.request(ctx, { name: 'alpha', target: 'space' })
  const pending = await card()
  expect(pending).toMatchObject({
    targetId: 'space:own:grok',
    targetLabel: `${state.spaces[0].name} · ${en.vendor.grok}`
  })
  const file = join(paths.strictHome('own'), '.agents/skills/alpha/SKILL.md')
  await expect(readFile(file)).rejects.toThrow()
  await tools.resolve(pending.id, true)
  expect(await request).toMatchObject({
    status: 'allowed',
    message: 'The skill is on. It loads from your next message.'
  })
  expect(await readFile(file, 'utf8')).toContain('Read this first.')
  expect(await tools.status(ctx, 'alpha')).toContainEqual({
    target: 'space',
    vendor: 'grok',
    state: 'current'
  })
})
it('does no placement before Allow; Deny returns no and Allow uses UI placement and records the session author', async () => {
  const denied = tools.request(ctx, { name: 'alpha', target: 'project' })
  const first = await card()
  await expect(readFile(join(root, 'repo/.claude/skills/alpha/SKILL.md'))).rejects.toThrow()
  await tools.resolve(first.id, false)
  expect(await denied).toEqual({ status: 'denied' })
  expect(await readSkillActivity(paths.skillsLibrary())).toHaveLength(1)
  const allowed = tools.request(ctx, { name: 'alpha', target: 'project' })
  const second = await card()
  await tools.resolve(second.id, true)
  expect(await allowed).toMatchObject({ status: 'allowed' })
  expect(await readFile(join(root, 'repo/.claude/skills/alpha/SKILL.md'), 'utf8')).toContain(
    'Read this first.'
  )
  expect((await readSkillActivity(paths.skillsLibrary()))[0]).toMatchObject({
    action: 'turned-on',
    actor: {
      kind: 'session',
      sessionId: 'session',
      spaceId: 'own',
      projectId: 'project',
      taskId: 'task',
      agent: 'claude'
    }
  })
  await expect(tools.resolve(second.id, true)).rejects.toThrow()
})
it('refuses Base, arbitrary ids and paths, local sources, credential URLs and cross-space callers', async () => {
  for (const input of [
    { name: 'alpha', target: 'base' },
    { name: 'alpha', target: '/tmp/skills' },
    { name: 'alpha', target: 'space:other:claude' },
    { name: '../escape', target: 'space' },
    { name: 'alpha', target: 'space', git: '/local/path' },
    { name: 'alpha', target: 'space', git: 'https://user:password@example.test/repo' }
  ])
    if (skillRequestSchema.safeParse(input).success) {
      await expect(tools.request(ctx, skillRequestSchema.parse(input))).rejects.toThrow()
    } else {
      expect(() => skillRequestSchema.parse(input)).toThrow()
    }
  await expect(
    tools.request({ ...ctx, spaceId: 'other' }, { name: 'alpha', target: 'space' })
  ).rejects.toThrow()
  expect(
    skillRequestSchema.safeParse({ name: 'alpha', target: 'project', folder: '/tmp' }).success
  ).toBe(false)
  await expect(tools.list({ ...ctx, spaceId: 'other' })).rejects.toThrow()
  state.sessions[0].agent = 'grok'
  await expect(tools.request(ctx, { name: 'alpha', target: 'project' })).rejects.toThrow(
    en.skillTools.targetUnavailable
  )
  state.sessions[0].agent = 'claude'
  expect(
    skillRequestSchema.safeParse({ name: 'alpha', target: 'project', vendor: 'codex' }).success
  ).toBe(false)
  state.spaces[0].configMode = 'shared'
  await expect(tools.request(ctx, { name: 'alpha', target: 'space' })).rejects.toThrow()
  expect(tools.pending()).toEqual([])
})
it('rechecks content, target and access at approval without overwriting changed or foreign copies', async () => {
  const request = tools.request(ctx, { name: 'alpha', target: 'space' })
  const first = await card()
  await writeFile(
    join(paths.skillsLibrary(), 'alpha/SKILL.md'),
    skillMarkdown('alpha', 'Changed', 'Changed after preview')
  )
  await tools.resolve(first.id, true)
  expect(await request).toMatchObject({ status: 'failed', message: en.skillTools.changed })
  const next = tools.request(ctx, { name: 'alpha', target: 'project' })
  const second = await card()
  state.projects[0].repoPath = join(root, 'moved')
  await tools.resolve(second.id, true)
  expect(await next).toMatchObject({ status: 'failed', message: en.skillTools.changed })
  const last = tools.request(ctx, { name: 'alpha', target: 'project' })
  const third = await card()
  state.settings.skillAgentAccess = 'off'
  tools.reconcile()
  expect(await last).toEqual({ status: 'denied' })
  expect(tools.pending()).toEqual([])
  await expect(tools.resolve(third.id, true)).rejects.toThrow()
})
it('settles pending requests on session revocation and shutdown', async () => {
  const request = tools.request(ctx, { name: 'alpha', target: 'space' })
  await card()
  tools.cancelSession('session')
  expect(await request).toEqual({ status: 'denied' })
  const last = tools.request(ctx, { name: 'alpha', target: 'space' })
  await card()
  tools.dispose()
  expect(await last).toEqual({ status: 'denied' })
})
it('keeps tool descriptions and all result messages neutral', () => {
  expect(JSON.stringify(en.skillTools)).not.toMatch(/account|limit|sign.in|switch/i)
})
it('defaults saved and fresh settings to Ask me and validates access and decisions at IPC', () => {
  expect(defaultState().settings.skillAgentAccess).toBe('ask')
  const legacy = defaultState()
  Reflect.deleteProperty(legacy.settings, 'skillAgentAccess')
  expect(normalizeState(legacy).settings.skillAgentAccess).toBe('ask')
  for (const mode of ['off', 'read', 'ask'])
    expect(parsePayload('updateSettings', [{ skillAgentAccess: mode }])).toEqual([
      { skillAgentAccess: mode }
    ])
  expect(() => parsePayload('updateSettings', [{ skillAgentAccess: 'auto' }])).toThrow()
  expect(parsePayload('readSkillRequests', [])).toEqual([])
  expect(parsePayload('resolveSkillRequest', ['request', true])).toEqual(['request', true])
  expect(() => parsePayload('resolveSkillRequest', ['request', 'allow'])).toThrow()
})
it('reports inherited skills as on in a shared space without making Base a write target', async () => {
  vi.stubEnv('MOLY_CLAUDE_BASE', join(root, 'base-claude'))
  const skills = placementService(
    () => state,
    env,
    () => {}
  )
  await skills.api.placeSkill('alpha', 'base:claude', false)
  state.spaces[0].configMode = 'shared'
  expect(await tools.status(ctx, 'alpha')).toContainEqual({
    target: 'space',
    vendor: 'claude',
    state: 'current'
  })
  await expect(tools.request(ctx, { name: 'alpha', target: 'space' })).rejects.toThrow()
})
it('records every allowed request even if the skill is already on', async () => {
  for (let i = 0; i < 2; i++) {
    const result = tools.request(ctx, { name: 'alpha', target: 'project' })
    await tools.resolve((await card()).id, true)
    expect(await result).toMatchObject({ status: 'allowed' })
  }
  expect(
    (await readSkillActivity(paths.skillsLibrary(), 'alpha'))
      .filter(({ actor }) => typeof actor === 'object')
      .map(({ action }) => action)
  ).toEqual(['turned-on', 'turned-on'])
})
it('cancels a request when its session is removed and rejects a duplicate while it is waiting', async () => {
  const result = tools.request(ctx, { name: 'alpha', target: 'space' })
  await card()
  await expect(tools.request(ctx, { name: 'alpha', target: 'space' })).rejects.toThrow('waiting')
  state.sessions[0].removing = true
  tools.reconcile()
  expect(await result).toEqual({ status: 'denied' })
  expect(events).toContainEqual(
    expect.objectContaining({ type: 'skill-request-result', status: 'denied' })
  )
})
it.each([true, false])(
  'previews a temporary git snapshot, then imports only on Allow (%s), retaining its source and cleaning up',
  async (allow) => {
    const snapshot = join(root, 'git-snapshot')
    await mkdir(join(snapshot, 'beta'), { recursive: true })
    await writeFile(
      join(snapshot, 'beta/SKILL.md'),
      skillMarkdown('beta', 'Test changes', 'Reviewed snapshot.')
    )
    const source = {
      kind: 'git' as const,
      url: 'https://example.test/skills',
      ref: 'main',
      subpath: 'skills',
      commit: 'abc123'
    }
    let cleaned = false
    vi.spyOn(git, 'withGitSkills').mockImplementation(async (_input, _env, work) => {
      try {
        return await work(snapshot, source)
      } finally {
        await rm(snapshot, { recursive: true, force: true })
        cleaned = true
      }
    })
    state.sessions[0].agent = 'codex'
    const result = tools.request(ctx, {
      name: 'beta',
      git: source.url,
      target: 'project'
    })
    const pending = await card()
    expect(pending).toMatchObject({
      source: expect.stringContaining('abc123'),
      markdown: expect.stringContaining('Reviewed snapshot.')
    })
    await expect(readFile(join(paths.skillsLibrary(), 'beta/SKILL.md'))).rejects.toThrow()
    await tools.resolve(pending.id, allow)
    expect(await result).toMatchObject({ status: allow ? 'allowed' : 'denied' })
    expect(cleaned).toBe(true)
    if (allow) {
      expect(await readFile(join(root, 'repo/.agents/skills/beta/SKILL.md'), 'utf8')).toContain(
        'Reviewed snapshot.'
      )
      const index = JSON.parse(await readFile(join(paths.skillsLibrary(), '.library.json'), 'utf8'))
      expect(index.skills.beta.source).toEqual({ ...source, subpath: 'skills/beta' })
      const entries = await readSkillActivity(paths.skillsLibrary(), 'beta')
      expect(entries.map(({ action }) => action)).toEqual(['turned-on', 'added'])
      expect(
        entries.every(({ actor }) => typeof actor === 'object' && actor.sessionId === 'session')
      ).toBe(true)
    } else {
      expect(await readSkillActivity(paths.skillsLibrary(), 'beta')).toEqual([])
      await expect(readFile(join(paths.skillsLibrary(), 'beta/SKILL.md'))).rejects.toThrow()
    }
  }
)
it('never overwrites a foreign or edited placement after approval', async () => {
  const folder = join(root, 'repo/.claude/skills/alpha')
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'SKILL.md'), 'Foreign content')
  const request = tools.request(ctx, { name: 'alpha', target: 'project' })
  await tools.resolve((await card()).id, true)
  expect(await request).toMatchObject({ status: 'failed', message: en.skillTools.conflict })
  expect(await readFile(join(folder, 'SKILL.md'), 'utf8')).toBe('Foreign content')
  await rm(folder, { recursive: true })
  const on = tools.request(ctx, { name: 'alpha', target: 'project' })
  await tools.resolve((await card()).id, true)
  await on
  await writeFile(join(folder, 'SKILL.md'), 'Edited content')
  const edited = tools.request(ctx, { name: 'alpha', target: 'project' })
  await tools.resolve((await card()).id, true)
  expect(await edited).toMatchObject({ status: 'failed', message: en.skillTools.conflict })
  expect(await readFile(join(folder, 'SKILL.md'), 'utf8')).toBe('Edited content')
  expect(await tools.status(ctx, 'alpha')).toContainEqual({
    target: 'project',
    vendor: 'claude',
    state: 'edited'
  })
})
it('refuses linked library folders instead of previewing or placing content outside the library', async () => {
  const folder = join(paths.skillsLibrary(), 'alpha')
  await rm(folder, { recursive: true })
  await symlink(join(root, 'source'), folder)
  await expect(tools.list(ctx)).rejects.toThrow()
  await expect(tools.status(ctx, 'alpha')).rejects.toThrow()
  expect(await tools.request(ctx, { name: 'alpha', target: 'project' })).toMatchObject({
    status: 'failed'
  })
  expect(tools.pending()).toEqual([])
})
it('does not follow a linked SKILL.md while listing or preparing a preview', async () => {
  const marker = join(paths.skillsLibrary(), 'alpha/SKILL.md')
  await rm(marker)
  await symlink(join(root, 'source/SKILL.md'), marker)
  await expect(tools.list(ctx)).rejects.toThrow()
  expect(await tools.request(ctx, { name: 'alpha', target: 'project' })).toMatchObject({
    status: 'failed'
  })
  expect(tools.pending()).toEqual([])
})
it('aborts git preparation on revocation and drains without publishing a card or leaking the error', async () => {
  const preparing = Promise.withResolvers<void>()
  vi.spyOn(git, 'withGitSkills').mockImplementation(async (_input, _env, _work, _run, signal) => {
    preparing.resolve()
    return new Promise((_resolve, reject) => {
      signal?.addEventListener('abort', () => reject(new Error('private sign-in details')), {
        once: true
      })
    })
  })
  const result = tools.request(ctx, {
    name: 'beta',
    git: 'https://example.test/repo',
    target: 'project'
  })
  await preparing.promise
  tools.cancelSession('session')
  expect(await result).toEqual({ status: 'denied' })
  await tools.drain()
  expect(tools.pending()).toEqual([])
  expect(JSON.stringify(events)).not.toContain('private')
})
it('expires an unanswered card and cleans up its timer', async () => {
  vi.useFakeTimers()
  const result = tools.request(ctx, { name: 'alpha', target: 'project' })
  await card()
  await vi.advanceTimersByTimeAsync(SKILL_REQUEST_TTL_MS)
  expect(await result).toEqual({ status: 'denied' })
  expect(tools.pending()).toEqual([])
  expect(vi.getTimerCount()).toBe(0)
})
it('revoking or replacing an MCP token cancels its pending skill request', async () => {
  const mcp = new MolylabMcp({
    server: { route: vi.fn(), port: 1234 },
    store: { get: () => state },
    sessions: { transcriptSnapshot: () => [] }
  })
  mcp.onRevoke((id) => tools.cancelSession(id))
  const token = mcp.issueToken('session')
  const result = tools.request(ctx, { name: 'alpha', target: 'space' })
  await card()
  expect(mcp.issueToken('session').token).not.toBe(token.token)
  expect(await result).toEqual({ status: 'denied' })
  const next = tools.request(ctx, { name: 'alpha', target: 'space' })
  await card()
  mcp.revoke('session')
  expect(await next).toEqual({ status: 'denied' })
})

it.each([
  { agent: 'codex', allow: true },
  { agent: 'codex', allow: false },
  { agent: 'grok', allow: true },
  { agent: 'grok', allow: false }
] as const)(
  'keeps a $agent card pending after 50 seconds and delivers its later decision ($allow)',
  async ({ agent, allow }) => {
    vi.useFakeTimers()
    state.sessions[0].agent = agent
    const result = tools.request(ctx, {
      name: 'alpha',
      target: agent === 'grok' ? 'space' : 'project'
    })
    const pending = await card()
    await vi.advanceTimersByTimeAsync(50_000)
    expect(await result).toEqual({ status: 'waiting', message: en.skillTools.waiting })
    expect(tools.pending()).toEqual([pending])
    await tools.resolve(pending.id, allow)
    await tools.drain()
    expect(deliver).toHaveBeenCalledWith(
      'session',
      `Skill request for alpha: ${allow ? (agent === 'grok' ? en.skillTools.allowedGrok : en.skillTools.allowed) : en.skillTools.denied}`
    )
    const placed =
      agent === 'grok'
        ? join(paths.strictHome('own'), '.agents/skills/alpha/SKILL.md')
        : join(root, 'repo/.agents/skills/alpha/SKILL.md')
    if (allow) expect(await readFile(placed, 'utf8')).toContain('Read this first.')
    else await expect(readFile(placed)).rejects.toThrow()
    expect(vi.getTimerCount()).toBe(0)
  }
)
it('refuses a git request whose name is already in the library before cloning or showing a card', async () => {
  const clone = vi.spyOn(git, 'withGitSkills')
  expect(
    await tools.request(ctx, {
      name: 'alpha',
      git: 'https://example.test/skills',
      target: 'project'
    })
  ).toEqual({ status: 'failed', message: en.skillTools.exists })
  expect(clone).not.toHaveBeenCalled()
  expect(
    events
      .filter((event) => event.type === 'skill-requests')
      .every((event) => event.requests.length === 0)
  ).toBe(true)
})
it('tells the agent a failed request in English and shows the author it in Moly’s language', async () => {
  setLanguage('ru')
  try {
    expect(
      await tools.request(ctx, {
        name: 'alpha',
        git: 'https://example.test/skills',
        target: 'project'
      })
    ).toEqual({ status: 'failed', message: en.skillTools.exists })
    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'skill-request-result',
        status: 'failed',
        message: `${RU_MARK}${en.skillTools.exists}`
      })
    )
  } finally {
    setLanguage('en')
  }
})
describe.each([
  { target: 'project', agent: 'claude', root: 'repo', parent: 'repo/.claude' },
  { target: 'project', agent: 'codex', root: 'repo', parent: 'repo/.agents' },
  { target: 'space', agent: 'claude', root: 'own', parent: 'own/claude' },
  { target: 'space', agent: 'codex', root: 'own', parent: 'own/codex' },
  { target: 'space', agent: 'grok', root: 'homes/own', parent: 'homes/own/.agents' }
] as const)('refuses a $target $agent symlink', ({ target, agent, root: targetRoot, parent }) => {
  const links = ['skills', 'parent', 'root'] as const
  let folders: Record<(typeof links)[number], string>
  let outside: string

  beforeEach(async () => {
    state.sessions[0].agent = agent
    folders = {
      root: join(root, targetRoot),
      parent: join(root, parent),
      skills: join(root, parent, 'skills')
    }
    outside = join(root, 'unrelated')
    await mkdir(folders.skills, { recursive: true })
    await mkdir(outside)
  })

  async function redirect(link: (typeof links)[number]): Promise<void> {
    await rm(folders[link], { recursive: true })
    await symlink(outside, folders[link])
  }

  it.each(links)('at %s before request', async (link) => {
    const activity = await readSkillActivity(paths.skillsLibrary())
    await redirect(link)
    const request = tools.request(ctx, { name: 'alpha', target })
    const outcome = await Promise.race([request, card()])
    if ('id' in outcome) await tools.resolve(outcome.id, false)
    expect(outcome).toEqual({ status: 'failed', message: en.skillTools.targetUnavailable })
    expect(
      events
        .filter((event) => event.type === 'skill-requests')
        .every((event) => event.requests.length === 0)
    ).toBe(true)
    expect(tools.pending()).toEqual([])
    expect(await readdir(outside)).toEqual([])
    expect(await readSkillActivity(paths.skillsLibrary())).toEqual(activity)
  })

  it.each(links)('at %s before Allow', async (link) => {
    const activity = await readSkillActivity(paths.skillsLibrary())
    const request = tools.request(ctx, { name: 'alpha', target })
    const pending = await card()
    await redirect(link)
    await tools.resolve(pending.id, true)
    expect(await request).toEqual({ status: 'failed', message: en.skillTools.targetUnavailable })
    expect(tools.pending()).toEqual([])
    expect(await readdir(outside)).toEqual([])
    expect(await readSkillActivity(paths.skillsLibrary())).toEqual(activity)
  })
})

describe('guards an approved placement', () => {
  let skills: string
  let outside: string
  beforeEach(async () => {
    skills = join(root, 'repo/.claude/skills')
    outside = join(root, 'outside')
    await mkdir(skills, { recursive: true })
    await mkdir(outside)
  })

  function afterLibraryCopy(hook: (staging: string) => Promise<void>): void {
    const copy = fsSafe.cpTree
    vi.spyOn(fsSafe, 'cpTree').mockImplementation(async (from, to, skip) => {
      const result = await copy(from, to, skip)
      if (from === join(paths.skillsLibrary(), 'alpha')) await hook(to)
      return result
    })
  }

  function afterRename(
    hook: (from: string, to: string, original: typeof rename) => Promise<void>
  ): void {
    const original = vi.mocked(rename).getMockImplementation()
    if (!original) throw new Error('Missing rename implementation')
    vi.mocked(rename).mockImplementation((from, to) => hook(String(from), String(to), original))
  }

  async function requestPlacement(
    source: 'library' | 'git' = 'library'
  ): ReturnType<SkillAgentTools['request']> {
    if (source === 'git') {
      await rm(join(paths.skillsLibrary(), 'alpha'), { recursive: true })
      await writeFile(join(paths.skillsLibrary(), '.library.json'), '{"version":1,"skills":{}}')
      vi.spyOn(git, 'withGitSkills').mockImplementation(async (_input, _env, work) =>
        work(join(root, 'source'), {
          kind: 'git',
          url: 'https://example.test/skills',
          ref: 'main',
          subpath: '',
          commit: 'abc123'
        })
      )
    }
    return tools.request(ctx, {
      name: 'alpha',
      target: 'project',
      ...(source === 'git' ? { git: 'https://example.test/skills' } : {})
    })
  }

  it('refuses a link swapped before copying without writing outside the target', async () => {
    const classify = placementState.classifySkillFolder
    vi.spyOn(placementState, 'classifySkillFolder').mockImplementation(async (...args) => {
      const result = await classify(...args)
      if (args[0] === join(skills, 'alpha')) {
        await rename(skills, join(root, 'saved'))
        await symlink(outside, skills)
      }
      return result
    })
    const pending = requestPlacement()
    await tools.resolve((await card()).id, true)
    expect(await pending).toEqual({ status: 'failed', message: en.skillTools.targetUnavailable })
    expect(await readdir(outside)).toEqual([])
  })

  it('removes only its staged copy when the skills folder is linked immediately before copying', async () => {
    await writeFile(join(outside, 'keep'), 'untouched')
    const copy = fsSafe.cpTree
    let redirected = false
    vi.spyOn(fsSafe, 'cpTree').mockImplementation(async (from, to, skip) => {
      if (from === join(paths.skillsLibrary(), 'alpha')) {
        redirected = true
        await rename(skills, join(root, 'saved'))
        await symlink(outside, skills)
      }
      return copy(from, to, skip)
    })
    const pending = requestPlacement()
    await tools.resolve((await card()).id, true)
    expect(await pending).toEqual({ status: 'failed', message: en.skillTools.targetUnavailable })
    expect(redirected).toBe(true)
    expect(await readdir(outside)).toEqual(['keep'])
    expect(await readFile(join(outside, 'keep'), 'utf8')).toBe('untouched')
  })

  it('leaves a staged symlink and its unrelated destination untouched on failure', async () => {
    await writeFile(join(outside, 'keep'), 'untouched')
    let stagedLink = ''
    afterLibraryCopy(async (staging) => {
      stagedLink = staging
      await rm(staging, { recursive: true })
      await symlink(outside, staging)
    })
    const pending = requestPlacement()
    await tools.resolve((await card()).id, true)
    expect(await pending).toEqual({ status: 'failed', message: en.skillTools.targetUnavailable })
    expect((await lstat(stagedLink)).isSymbolicLink()).toBe(true)
    expect(await readdir(outside)).toEqual(['keep'])
    expect(await readFile(join(outside, 'keep'), 'utf8')).toBe('untouched')
  })

  it.each(['inside', 'outside'] as const)(
    'leaves a placed symlink to an unrelated %s directory untouched after rename',
    async (location) => {
      const unrelated = location === 'inside' ? join(root, 'repo/unrelated') : outside
      await mkdir(unrelated, { recursive: true })
      await writeFile(join(unrelated, 'keep'), 'untouched')
      afterRename(async (from, to, originalRename) => {
        await originalRename(from, to)
        if (to === join(skills, 'alpha')) {
          await originalRename(to, from)
          await symlink(unrelated, to)
        }
      })
      const pending = requestPlacement()
      await tools.resolve((await card()).id, true)
      expect(await pending).toEqual({ status: 'failed', message: en.skillTools.targetUnavailable })
      expect((await lstat(join(skills, 'alpha'))).isSymbolicLink()).toBe(true)
      expect(await readdir(skills)).toEqual(['alpha'])
      expect(await readdir(unrelated)).toEqual(['keep'])
      expect(await readFile(join(unrelated, 'keep'), 'utf8')).toBe('untouched')
      await expect(lstat(join(root, 'repo/.claude/.molylab-trash'))).rejects.toMatchObject({
        code: 'ENOENT'
      })
    }
  )

  it.each(['skills', 'parent', 'root'] as const)(
    'refuses a %s link swapped during copying',
    async (level) => {
      const link =
        level === 'skills'
          ? skills
          : level === 'parent'
            ? join(root, 'repo/.claude')
            : join(root, 'repo')
      let stagedInside = false
      afterLibraryCopy(async (staging) => {
        stagedInside = staging.startsWith((await realpath(skills)) + '/')
        await rename(link, join(root, 'saved'))
        await symlink(outside, link)
      })
      const pending = requestPlacement()
      await tools.resolve((await card()).id, true)
      expect(await pending).toEqual({ status: 'failed', message: en.skillTools.targetUnavailable })
      expect(stagedInside).toBe(true)
      expect(await readdir(outside)).toEqual([])
      expect(
        (await readSkillActivity(paths.skillsLibrary())).some(
          ({ actor }) => typeof actor === 'object'
        )
      ).toBe(false)
    }
  )

  it('refuses a link swapped after the last placement-state check without renaming into it', async () => {
    let copied = false
    afterLibraryCopy(async () => {
      copied = true
    })
    const classify = placementState.classifySkillFolder
    vi.spyOn(placementState, 'classifySkillFolder').mockImplementation(async (...args) => {
      const result = await classify(...args)
      if (copied && args[0] === join(skills, 'alpha')) {
        copied = false
        await rename(skills, join(root, 'saved'))
        await symlink(outside, skills)
      }
      return result
    })
    const pending = requestPlacement()
    await tools.resolve((await card()).id, true)
    expect(await pending).toEqual({ status: 'failed', message: en.skillTools.targetUnavailable })
    expect(vi.mocked(rename).mock.calls.some(([, to]) => to === join(skills, 'alpha'))).toBe(false)
    expect(await readdir(outside)).toEqual([])
  })

  it('leaves an existing unrelated managed copy untouched after a copy-time redirect', async () => {
    await placeSkill(paths.skillsLibrary(), 'alpha', outside)
    const original = await readFile(join(outside, 'alpha/SKILL.md'), 'utf8')
    afterLibraryCopy(async () => {
      await rename(skills, join(root, 'saved'))
      await symlink(outside, skills)
    })
    const pending = requestPlacement()
    await tools.resolve((await card()).id, true)
    expect(await pending).toEqual({ status: 'failed', message: en.skillTools.targetUnavailable })
    expect(await readFile(join(outside, 'alpha/SKILL.md'), 'utf8')).toBe(original)
  })

  it('never rolls back through a redirected target after an approved git placement', async () => {
    const writeIndex = libraryIndex.writeLibraryIndex
    vi.spyOn(libraryIndex, 'writeLibraryIndex').mockImplementation(async (...args) => {
      if (args[1].skills.alpha) {
        await rename(skills, join(root, 'saved'))
        await symlink(outside, skills)
        await placeSkill(paths.skillsLibrary(), 'alpha', outside)
        throw new Error('index interrupted')
      }
      return writeIndex(...args)
    })
    const pending = requestPlacement('git')
    await tools.resolve((await card()).id, true)
    expect(await pending).toMatchObject({ status: 'failed' })
    expect(await readFile(join(outside, 'alpha/SKILL.md'), 'utf8')).toContain('Read this first.')
  })

  it('leaves an outside placed folder untouched when a link is swapped at rename', async () => {
    await rm(outside, { recursive: true })
    afterRename(async (from, to, originalRename) => {
      if (to === join(skills, 'alpha')) {
        await originalRename(skills, outside)
        await writeFile(join(outside, 'keep'), 'untouched')
        await symlink(outside, skills)
      }
      await originalRename(from, to)
    })
    const pending = requestPlacement()
    await tools.resolve((await card()).id, true)
    expect(await pending).toEqual({ status: 'failed', message: en.skillTools.targetUnavailable })
    expect((await readdir(outside)).sort()).toEqual(['alpha', 'keep'])
    expect(await readFile(join(outside, 'keep'), 'utf8')).toBe('untouched')
    const trash = join(root, 'repo/.claude/.molylab-trash')
    await expect(lstat(trash)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(join(outside, 'alpha/SKILL.md'), 'utf8')).toContain('Read this first.')
  })

  it('leaves an outside placed folder untouched when the parent is linked at rename', async () => {
    await rm(outside, { recursive: true })
    afterRename(async (from, to, originalRename) => {
      if (to === join(skills, 'alpha')) {
        await originalRename(join(root, 'repo/.claude'), outside)
        await symlink(outside, join(root, 'repo/.claude'))
      }
      await originalRename(from, to)
    })
    const pending = requestPlacement()
    await tools.resolve((await card()).id, true)
    expect(await pending).toEqual({ status: 'failed', message: en.skillTools.targetUnavailable })
    expect(await readdir(outside)).toEqual(['skills'])
    expect(await readdir(join(outside, 'skills'))).toEqual(['alpha'])
  })
})

it('keeps user-driven placements through a linked skills folder unchanged', async () => {
  const outside = join(root, 'outside')
  const parent = join(root, 'repo/.claude')
  await mkdir(outside)
  await mkdir(parent, { recursive: true })
  await symlink(outside, join(parent, 'skills'))
  const skills = placementService(
    () => state,
    env,
    () => {}
  )
  expect(await skills.api.placeSkill('alpha', 'project:project:claude', false)).toMatchObject({
    state: 'current'
  })
  expect(await readFile(join(outside, 'alpha/SKILL.md'), 'utf8')).toContain('Read this first.')
})

it('reports a missing skill when requesting status for a name outside the library', async () => {
  await expect(tools.status(ctx, 'missing')).rejects.toThrow(t('skillTools.missing'))
})
