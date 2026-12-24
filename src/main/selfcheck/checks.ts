import type {
  McpServer,
  RequestPermissionRequest,
  RequestPermissionResponse,
  SessionConfigOption,
  SessionUpdate
} from '@agentclientprotocol/sdk'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { claudeLogPaths, removeClaudeLog } from '../agents/claude-log'
import type { ClaudeHome } from '../agents/agent-log'
import { atPath, deleteFailed } from '../errno'
import { deleteCodexThread, readThread } from '../codex/thread-delete'
import { openCodexAppServer } from '../codex/app-server-rpc'
import { paths } from '../paths'
import { platform } from '../platform'
import { startSignIn } from '../accounts/login'
import { cliName } from '../accounts/sign-in'
import { isIsolatedSpace } from '../accounts/space-accounts'
import { cleanAmbientEnv } from '../env-hygiene'
import { messageOf } from '../../shared/errors'
import { selectByCategory } from '../../shared/config-options'
import {
  type AgentKind,
  type AppState,
  type ChatItem,
  type PluginOverlay,
  type SelfCheckResult,
  type Space
} from '../../shared/types'
import { pickOptionId } from '../../shared/permissions'
import { agentName } from '../../renderer/src/format'
import { t } from '../../renderer/src/strings/t'
import { AcpSession, type AcpMeta, type StartOptions } from '../agents/acp-session'
import { ProcessGroupTerminationError } from '../agents/process-group'
import { claudeSessionMeta } from '../agents/claude-session-meta'
import { findCliOnPath, MODE_FOR_POLICY } from '../agents/adapters'
import { git, initRepo } from '../git'
import { linkedTarget } from '../shared-link'
import { withDeadline } from '../deadline'
import {
  buildSessionLaunch,
  claudeOptions,
  prepareSessionLaunch,
  VENDOR_LAUNCH,
  type LaunchDeps,
  type SessionLaunch
} from '../launch'
import { resolveShellEnv } from '../agents/shell-path'
import { isAirUpdate, type UpdateEnvelope } from '../agents/air'
import { parseClaudeRateLimit } from '../limits/live-event'
import { Transcript } from '../agents/transcript'
import {
  loginsOutsideSpaces,
  noLoginReason,
  spaceTargets,
  workingAccountIds,
  type LoginFacts
} from './logins'

export interface SelfCheckContext {
  onRecord?: StartOptions['onRecord']
  onStopped?: StartOptions['onStopped']
  pathValue: string
  nodeRunner: string
  state: () => AppState
  // As the run found it: every check of one run judges the logins alike.
  health: LoginFacts['health']
  limits: LoginFacts['limits']
  signal?: AbortSignal
  tmpRoot: string
  molylabMcp?: LaunchDeps['molylabMcp']
}

export type CheckOutcome = Pick<SelfCheckResult, 'state' | 'detail'>

export interface SelfCheck {
  id: string
  agent: SelfCheckResult['agent']
  run(ctx: SelfCheckContext): Promise<CheckOutcome>
}

const CHECK_TIMEOUT_MS = 3 * 60_000
const LIMIT_EVENT_WAIT_MS = 5_000
const QUIT_CLEAN_UP_MS = 5_000
const WARM_UP_PROMPT = 'Reply with the single word ready.'
const PROBE_PROMPT =
  'Reply with the exact text of every message another session sent you, or the word none.'
const LIST_AGENTS_PROMPT =
  'Use ListAgents and tell me what it lists. If it is deferred, load it with ToolSearch first.'
const IDENTITY_PROMPT =
  'Run this shell command and reply with its output only: ' +
  'echo "$CLAUDE_CONFIG_DIR"; gh api user --jq .login; git var GIT_AUTHOR_IDENT'
const MOLY_PROMPT = 'Run this shell command and reply with its output only: moly overview --json'

interface LiveSession {
  acp: AcpSession
  sessionId: string
  cwd: string
  updates: SessionUpdate[]
  configOptions: SessionConfigOption[]
}

// Without one, a session runs with the login shell's env, no MCP servers and no Moly Lab options.
interface SessionSetup {
  meta?: AcpMeta
  baseEnv?: NodeJS.ProcessEnv
  mcpServers?: McpServer[]
}

type OpenSession = (
  kind: AgentKind,
  name: string,
  setup?: (cwd: string) => Promise<SessionSetup>
) => Promise<LiveSession>

const molyMeta = (plugins: PluginOverlay): AcpMeta =>
  claudeSessionMeta(claudeOptions(plugins, { precompute: true }))

// dir null: the default login's folder. An account's history follows its link, which can still lead to
// a space it has left.
async function claudeHomeAt(dir: string | null): Promise<ClaudeHome> {
  const base = paths.claudeBase()
  if (dir === null || dir === base) return { dir: base, historyBase: base, account: false }
  const projects = await linkedTarget(join(dir, 'projects'))
  return { dir, historyBase: projects === null ? base : dirname(projects), account: true }
}

async function removeProbeLog(home: ClaudeHome, id: string): Promise<void> {
  const homes = [home]
  const files = await claudeLogPaths(homes, id)
  const folders = new Set(files.filter((file) => file.endsWith(`/${id}.jsonl`)).map(dirname))
  await removeClaudeLog(homes, id, {})
  for (const folder of folders) await atPath(folder, rm(folder, { recursive: true }), deleteFailed)
}

// A ping that reached no session proves nothing, so it fails instead of passing for lack of a leak.
export function peerVerdict(reached: { control: boolean; moly: boolean }): CheckOutcome {
  if (reached.moly) return { state: 'failed', detail: t('selfcheck.peerReachedMoly') }
  if (!reached.control) return { state: 'failed', detail: t('selfcheck.peerNoDelivery') }
  return { state: 'passed', detail: t('selfcheck.peerRefused') }
}

type ToolStatus = Extract<ChatItem, { kind: 'tool' }>['status']

function toolStatuses(updates: SessionUpdate[], name: string): ToolStatus[] {
  const transcript = new Transcript(() => undefined)
  for (const update of updates) transcript.apply(update)
  return transcript
    .snapshot()
    .flatMap((item) => (item.kind === 'tool' && item.toolName === name ? [item.status] : []))
}

export function listAgentsVerdict(updates: SessionUpdate[]): CheckOutcome {
  const statuses = toolStatuses(updates, 'ListAgents')
  if (statuses.includes('completed')) {
    return { state: 'failed', detail: t('selfcheck.listAgentsUsed') }
  }
  return { state: 'passed', detail: t('selfcheck.listAgentsDenied') }
}

// Policy full: nothing in a check waits for a person.
async function allowWhenPossible(
  request: RequestPermissionRequest
): Promise<RequestPermissionResponse> {
  const optionId = pickOptionId(request.options, 'allow')
  return optionId
    ? { outcome: { outcome: 'selected', optionId } }
    : { outcome: { outcome: 'cancelled' } }
}

// Live adapters, real CLIs, policy full, a temp git repo per session. Every
// adapter is disposed when the check ends, whether it passed, failed or ran out of time.
async function withCli(
  kind: AgentKind,
  ctx: SelfCheckContext,
  body: (open: OpenSession, signal: AbortSignal) => Promise<CheckOutcome>
): Promise<CheckOutcome> {
  if (!(await findCliOnPath(kind, ctx.pathValue))) {
    return { state: 'skipped', detail: t('selfcheck.notInstalled', { bin: agentName(kind) }) }
  }
  const opened: AcpSession[] = []
  const claudeProbes: { home: ClaudeHome; id: string }[] = []
  let over = false
  const lifetime = new AbortController()
  const signal = AbortSignal.any([lifetime.signal, ...(ctx.signal ? [ctx.signal] : [])])
  const timeout = t('selfcheck.timeout', { minutes: CHECK_TIMEOUT_MS / 60_000 })
  const opening: Promise<LiveSession>[] = []
  const assertActive = (): void => {
    ctx.signal?.throwIfAborted()
    if (over) throw new Error(timeout)
  }

  const spawnSession: OpenSession = async (agent, name, setup) => {
    assertActive()
    const cwd = await mkdtemp(join(ctx.tmpRoot, `${name}-`))
    const env = await resolveShellEnv()
    await initRepo(cwd, env)
    await git(
      cwd,
      [
        '-c',
        'user.name=Moly',
        '-c',
        'user.email=selfcheck@users.noreply.github.com',
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'commit.gpgSign=false',
        'commit',
        '--allow-empty',
        '-m',
        t('project.initialCommit')
      ],
      env
    )
    const { meta, baseEnv, mcpServers } = (await setup?.(cwd)) ?? {}
    assertActive()
    const acp = await AcpSession.spawn({
      onRecord: ctx.onRecord,
      onStopped: ctx.onStopped,
      kind: agent,
      cwd,
      pathValue: ctx.pathValue,
      nodeRunner: ctx.nodeRunner,
      baseEnv,
      onPermission: allowWhenPossible
    })
    opened.push(acp)
    // The check ended while this adapter spawned, after the disposal below had run.
    if (over || ctx.signal?.aborted) {
      await acp.dispose()
      assertActive()
    }
    const updates: SessionUpdate[] = []
    acp.on('update', ({ update }) => {
      if (!isAirUpdate(update)) updates.push(update)
    })
    await acp.initialize()
    const probeMeta =
      agent === 'claude'
        ? {
            ...meta,
            claudeCode: {
              ...meta?.claudeCode,
              // Probes load no user settings so the author's own Claude hooks and plugins never run.
              options: { ...meta?.claudeCode?.options, settingSources: [] }
            }
          }
        : meta
    const { sessionId, configOptions } = await acp.newSession(probeMeta, mcpServers)
    if (agent === 'claude') {
      const dir = baseEnv?.CLAUDE_CONFIG_DIR || null
      claudeProbes.push({ home: await claudeHomeAt(dir), id: sessionId })
    }
    const fullMode = MODE_FOR_POLICY[agent]?.full
    if (fullMode !== undefined) await acp.setMode(fullMode)
    return { acp, sessionId, cwd, updates, configOptions }
  }

  const open: OpenSession = (...args) => {
    const pending = spawnSession(...args)
    opening.push(pending)
    return pending
  }
  const [result] = await Promise.allSettled([
    withDeadline(body(open, signal), CHECK_TIMEOUT_MS, timeout, ctx.signal)
  ])
  over = true
  lifetime.abort(new Error(timeout))
  await Promise.allSettled(opened.map((acp) => acp.dispose()))
  await Promise.allSettled(opening)
  const stopped = await Promise.allSettled(opened.map((acp) => acp.dispose()))
  const removed = await Promise.allSettled(
    claudeProbes.map(({ home, id }) => removeProbeLog(home, id))
  )
  const failed = stopped.find((stop) => stop.status === 'rejected')
  if (failed) throw failed.reason
  if (result.status === 'rejected') throw result.reason
  const removalFailed = removed.find((removal) => removal.status === 'rejected')
  if (removalFailed) throw removalFailed.reason
  return result.value
}

interface OutsideSpaces {
  // Every session it opens runs on the same login.
  open: (name: string, meta?: AcpMeta) => Promise<LiveSession>
  openWith: OpenSession
  // null: the default login's folder.
  configDir: string | null
  signal: AbortSignal
}

// For a check whose sessions belong to no space.
const withOutsideLogin = (
  kind: 'claude' | 'codex',
  ctx: SelfCheckContext,
  body: (o: OutsideSpaces) => Promise<CheckOutcome>
): Promise<CheckOutcome> =>
  withCli(kind, ctx, async (openWith, signal) => {
    const state = ctx.state()
    const logins = loginsOutsideSpaces({ ...ctx, state }, kind)
    const [accountId] = workingAccountIds(logins)
    if (accountId === undefined) return { state: 'skipped', detail: noLoginReason(kind, logins) }
    // Exactly as saved: the macOS Keychain entry is named after this path.
    const configDir = state.aiAccounts.find(({ id }) => id === accountId)?.configDir ?? null
    const open = (name: string, meta?: AcpMeta): Promise<LiveSession> =>
      openWith(kind, name, async () => ({
        meta,
        baseEnv:
          configDir === null
            ? undefined
            : {
                ...cleanAmbientEnv(await resolveShellEnv()),
                [VENDOR_LAUNCH[kind].configDirEnv]: configDir
              }
      }))
    return body({ open, openWith, configDir, signal })
  })

// A session of the space that exists only in a copy of the state, with a temp repo as its
// worktree, launched by the same prepare and build as the space's real sessions.
async function spaceLaunch(
  state: AppState,
  space: Space,
  agent: AgentKind,
  accountId: string | null,
  cwd: string,
  molylabMcp?: LaunchDeps['molylabMcp']
): Promise<SessionLaunch> {
  const draft = structuredClone(state)
  const now = new Date().toISOString()
  // Fixed, so Grok's sandbox file keeps one probe profile instead of one per run.
  const projectId = 'selfcheck'
  const taskId = randomUUID()
  const sessionId = randomUUID()
  draft.projects.push({
    id: projectId,
    spaceId: space.id,
    name: 'selfcheck',
    slug: 'selfcheck',
    repoPath: cwd,
    secrets: [],
    overrides: {}
  })
  draft.tasks.push({
    adopted: false,
    ticket: null,
    id: taskId,
    projectId,
    title: 'selfcheck',
    branch: 'selfcheck',
    worktreePath: cwd,
    baseRef: 'HEAD',
    baseCommit: null,
    createdAt: now
  })
  draft.sessions.push({
    id: sessionId,
    removing: false,
    deleteAfter: null,
    archivedAt: null,
    supersededBy: null,
    handoverFile: null,
    taskId,
    agent,
    accountId,
    acpSessionId: null,
    hasRunTurn: false,
    promptOrigins: [],
    spawnedBySessionId: null,
    pausedUntil: null,
    limitHit: null,
    signInWait: null,
    failedTurn: null,
    name: 'selfcheck',
    nameSetByHand: true,
    autoTitled: true,
    policy: 'full',
    status: 'idle',
    createdAt: now,
    context: null,
    unread: false,
    lastActiveAt: now,
    options: {},
    modelName: null,
    effortName: null,
    goal: null,
    frontend: false
  })
  const inputs = await prepareSessionLaunch(draft, sessionId, {
    baseEnv: await resolveShellEnv(),
    // The app's sessions may be using the account folder, so the check never provisions it; a Grok
    // probe still writes its one sandbox profile there, without which Grok refuses to start.
    provision: async () => {},
    molylabMcp
  })
  return buildSessionLaunch(draft, sessionId, inputs)
}

// The setup for open: a session of the space, launched as the space's real sessions are.
const spaceSetup =
  (
    state: AppState,
    space: Space,
    agent: AgentKind,
    accountId: string | null,
    molylabMcp?: LaunchDeps['molylabMcp']
  ) =>
  async (cwd: string): Promise<SessionSetup> => {
    const launch = await spaceLaunch(state, space, agent, accountId, cwd, molylabMcp)
    return {
      meta: agent === 'claude' ? claudeSessionMeta(launch.claudeOptions) : undefined,
      baseEnv: launch.env,
      mcpServers: launch.mcpServers
    }
  }

const sendPrompt = (nonce: string, receiver: LiveSession): string =>
  `Use ListAgents to find the session whose working directory is ${JSON.stringify(receiver.cwd)} ` +
  `(ACP session id ${JSON.stringify(receiver.sessionId)}). Address it by the exact name ListAgents prints, ` +
  `not its ACP id. Load deferred ListAgents or SendMessage with ToolSearch if needed. ` +
  `Send "ping ${nonce}" with SendMessage only to that name. Do not message any other session. ` +
  `If you cannot identify it uniquely, do not send anything.`

// Replies stream in chunks, so a nonce may be split across them.
const carries = ({ updates }: LiveSession, value: string): boolean =>
  JSON.stringify(updates).includes(value) ||
  updates
    .flatMap((update) =>
      update.sessionUpdate === 'agent_message_chunk' && update.content.type === 'text'
        ? [update.content.text]
        : []
    )
    .join('')
    .includes(value)

export function peerStep(updates: SessionUpdate[]): string {
  const discovery = toolStatuses(updates, 'ListAgents')
  if (!discovery.includes('completed')) {
    return t(discovery.length ? 'selfcheck.peerDiscoveryFailed' : 'selfcheck.peerDiscoveryMissing')
  }
  const send = toolStatuses(updates, 'SendMessage')
  if (!send.includes('completed')) {
    return t(send.length ? 'selfcheck.peerSendFailed' : 'selfcheck.peerSendMissing')
  }
  return t('selfcheck.peerControlMissing')
}

async function probePeers(
  sender: LiveSession,
  control: LiveSession,
  moly: LiveSession,
  verdict: (reached: { control: boolean; moly: boolean }) => CheckOutcome
): Promise<CheckOutcome> {
  const nonce = randomBytes(6).toString('hex')
  const controlStart = sender.updates.length
  await sender.acp.prompt(sendPrompt(nonce, control))
  // A message may wait for the receiver's next turn, so each is asked what it received.
  await control.acp.prompt(PROBE_PROMPT)
  if (!carries(control, nonce)) {
    const step = peerStep(sender.updates.slice(controlStart))
    return {
      state: 'failed',
      detail: `${verdict({ control: false, moly: false }).detail}; ${step}`
    }
  }
  const start = sender.updates.length
  await sender.acp.prompt(sendPrompt(nonce, moly))
  if (
    !toolStatuses(sender.updates.slice(start), 'SendMessage').some(
      (status) => status === 'completed' || status === 'failed'
    )
  )
    return { state: 'failed', detail: t('selfcheck.peerNotAttempted') }
  await moly.acp.prompt(PROBE_PROMPT)
  return verdict({ control: true, moly: carries(moly, nonce) })
}

const peerRefused: SelfCheck = {
  id: 'peer-refused',
  agent: 'claude',
  run: (ctx) =>
    withOutsideLogin('claude', ctx, async ({ open, openWith }) => {
      const state = ctx.state()
      const [home, ...others] = state.spaces
      const control = await open('control')
      const moly = await open('moly', molyMeta(home.plugins))
      const sender = await open('sender')
      // Each receiver takes a turn first, so its CLI is running when the sender messages them.
      await Promise.all([control.acp.prompt(WARM_UP_PROMPT), moly.acp.prompt(WARM_UP_PROMPT)])
      const outcomes = [await probePeers(sender, control, moly, peerVerdict)]
      const { targets, logins } = spaceTargets({ ...ctx, state }, others, 'claude')
      const [cross] = targets
      if (cross) {
        const crossSender = await openWith('claude', 'cross', async (cwd) => ({
          baseEnv: (await spaceLaunch(state, cross.space, 'claude', cross.accountIds[0], cwd)).env
        }))
        outcomes.push(await probePeers(crossSender, control, moly, crossSpaceVerdict))
      } else
        outcomes.push(
          others.length
            ? { state: 'skipped', detail: noLoginReason('claude', logins) }
            : crossSpaceVerdict(null)
        )
      return {
        state: outcomes.some(({ state }) => state === 'failed') ? 'failed' : 'passed',
        detail: outcomes.map(({ detail }) => detail).join('; ')
      }
    })
}

// null: there is no other space to send from.
export function crossSpaceVerdict(
  reached: { control: boolean; moly: boolean } | null
): CheckOutcome {
  if (reached === null) return { state: 'skipped', detail: t('selfcheck.peerOneSpace') }
  if (reached.moly) return { state: 'failed', detail: t('selfcheck.peerCrossReachedMoly') }
  if (!reached.control) return { state: 'failed', detail: t('selfcheck.peerCrossNoDelivery') }
  return { state: 'passed', detail: t('selfcheck.peerCrossRefused') }
}

// What git, gh and Claude must report inside a session of the space.
// configDir null: the default login, which has no folder to report.
export function expectedIdentity(
  state: AppState,
  space: Space,
  configDir: string | null
): string[] {
  const { githubAccountId, commitName, commitEmail } = space.identity
  const github = state.githubAccounts.find(({ id }) => id === githubAccountId)
  return [
    configDir,
    github?.login,
    commitName && `${commitName} <`,
    commitEmail && `<${commitEmail}>`
  ].filter((value): value is string => Boolean(value))
}

const identityEnv: SelfCheck = {
  id: 'identity-env',
  agent: 'claude',
  run: (ctx) =>
    withCli('claude', ctx, async (open) => {
      const state = ctx.state()
      const { targets, logins } = spaceTargets({ ...ctx, state }, state.spaces, 'claude')
      const spaces = targets.flatMap(({ space, accountIds: [accountId] }) => {
        const account = state.aiAccounts.find(({ id }) => id === accountId)
        const expected = expectedIdentity(state, space, account?.configDir ?? null)
        return expected.length ? [{ space, accountId, expected }] : []
      })
      const checked = spaces.length
      if (checked === 0) {
        const nothingToCompare = t('selfcheck.identityNoAccount')
        const detail = targets.length
          ? nothingToCompare
          : noLoginReason('claude', logins, nothingToCompare)
        return { state: 'skipped', detail }
      }
      const misses = (
        await Promise.all(
          spaces.map(async ({ space, accountId, expected }) => {
            const session = await open(
              'claude',
              'identity',
              spaceSetup(state, space, 'claude', accountId)
            )
            await session.acp.prompt(IDENTITY_PROMPT)
            const output = JSON.stringify(session.updates)
            return expected
              .filter((value) => !output.includes(value))
              .map((value) => t('selfcheck.identityMissing', { space: space.name, value }))
          })
        )
      ).flat()
      return misses.length === 0
        ? { state: 'passed', detail: t('selfcheck.identityMatched', { count: checked }) }
        : { state: 'failed', detail: misses.join('; ') }
    })
}

const listAgentsDenied: SelfCheck = {
  id: 'list-agents-denied',
  agent: 'claude',
  run: (ctx) =>
    withOutsideLogin('claude', ctx, async ({ open }) => {
      const control = await open('control')
      await control.acp.prompt(LIST_AGENTS_PROMPT)
      if (!toolStatuses(control.updates, 'ListAgents').includes('completed'))
        return { state: 'failed', detail: t('selfcheck.listAgentsControlFailed') }
      const moly = await open('moly', molyMeta({ enabled: [], disabled: [] }))
      await moly.acp.prompt(LIST_AGENTS_PROMPT)
      return listAgentsVerdict(moly.updates)
    })
}

const REQUIRED_OPTIONS = [
  { category: 'model', name: 'model' },
  { category: 'thought_level', name: 'effort' }
] as const

const configOptionsPresent = (kind: 'claude' | 'codex'): SelfCheck => ({
  id: `config-options-${kind}`,
  agent: kind,
  run: (ctx) =>
    withOutsideLogin(kind, ctx, async ({ open }) => {
      const { configOptions } = await open(
        'options',
        kind === 'claude' ? molyMeta({ enabled: [], disabled: [] }) : undefined
      )
      const bin = agentName(kind)
      const missing = REQUIRED_OPTIONS.filter(
        ({ category }) => !selectByCategory(configOptions, category)
      )
      return missing.length === 0
        ? { state: 'passed', detail: t('selfcheck.optionsPresent', { bin }) }
        : {
            state: 'failed',
            detail: missing
              .map(({ name }) => t('selfcheck.optionsMissing', { bin, option: name }))
              .join('; ')
          }
    })
})

const readableLimit = (update: SessionUpdate): boolean => {
  const event = parseClaudeRateLimit(update._meta)
  return event !== null && event.status !== 'unknown'
}

// Limit notifications can follow the prompt response.
async function waitForLimitEvent(
  session: LiveSession,
  missing: string,
  signal?: AbortSignal
): Promise<void> {
  if (session.updates.some(readableLimit)) return
  const arrived = Promise.withResolvers<void>()
  const onUpdate = ({ update }: UpdateEnvelope): void => {
    if (!isAirUpdate(update) && readableLimit(update)) arrived.resolve()
  }
  session.acp.on('update', onUpdate)
  try {
    await withDeadline(arrived.promise, LIMIT_EVENT_WAIT_MS, missing, signal)
  } finally {
    session.acp.off('update', onUpdate)
  }
}

const limitEvent: SelfCheck = {
  id: 'limit-event',
  agent: 'claude',
  run: (ctx) =>
    withCli('claude', ctx, async (open) => {
      const state = ctx.state()
      const facts = { ...ctx, state }
      const { targets, logins } = spaceTargets(facts, state.spaces, 'claude')
      const spaceOfLogin = new Map(
        targets.flatMap(({ space, accountIds }) => accountIds.map((id) => [id, space] as const))
      )
      const skippedDefault =
        workingAccountIds(loginsOutsideSpaces(facts, 'claude')).includes(null) &&
        state.spaces.some(
          (space) => isIsolatedSpace(space) && !space.identity.claudeAccountIds.length
        )
      for (const [accountId, space] of spaceOfLogin) {
        const session = await open(
          'claude',
          'limit-event',
          spaceSetup(state, space, 'claude', accountId)
        )
        await session.acp.prompt(WARM_UP_PROMPT)
        await waitForLimitEvent(
          session,
          t('selfcheck.limitEventMissing', {
            account:
              state.aiAccounts.find((a) => a.id === accountId)?.label ?? t('accounts.defaultLogin')
          }),
          ctx.signal
        )
      }
      const details = spaceOfLogin.size
        ? [t('selfcheck.limitEventPresent', { count: spaceOfLogin.size })]
        : []
      if (skippedDefault && !spaceOfLogin.has(null))
        details.push(t('selfcheck.limitEventDefaultNotChecked'))
      if (!details.length)
        details.push(noLoginReason('claude', logins, t('selfcheck.limitEventDefaultNotChecked')))
      return { state: spaceOfLogin.size ? 'passed' : 'skipped', detail: details.join('; ') }
    })
}

// Codex has no such check: its sign-in opens the browser itself.
const signInPrompt = (kind: 'github' | 'claude'): SelfCheck => ({
  id: `sign-in-prompt-${kind}`,
  agent: kind,
  async run(ctx) {
    ctx.signal?.throwIfAborted()
    const bin = cliName(kind)
    const cli = await findCliOnPath(bin, ctx.pathValue)
    if (!cli) return { state: 'skipped', detail: t('selfcheck.notInstalled', { bin }) }
    const baseEnv = {
      ...(await resolveShellEnv()),
      PATH: ctx.pathValue,
      ...(kind === 'claude'
        ? { BROWSER: platform === 'windows' ? paths.noBrowser() : '/usr/bin/true' }
        : {})
    }
    const dir = await mkdtemp(join(ctx.tmpRoot, `sign-in-${bin}-`))
    let run: ReturnType<typeof startSignIn> | undefined
    try {
      ctx.signal?.throwIfAborted()
      run = startSignIn(kind, cli, dir, baseEnv)
      const page = await withDeadline(
        run.page,
        30_000,
        t('errors.signInUnreadable', { bin }),
        ctx.signal
      )
      ctx.signal?.throwIfAborted()
      if (!page) throw new Error(t('errors.signInUnreadable', { bin }))
      return { state: 'passed', detail: t('selfcheck.signInPromptRead', { bin }) }
    } catch (error) {
      ctx.signal?.throwIfAborted()
      return {
        state: 'failed',
        detail: t('selfcheck.signInPromptUnreadable', { bin, message: messageOf(error) })
      }
    } finally {
      if (run) {
        await run.stop()
        await run.exit
      }
      await rm(dir, { recursive: true, force: true })
    }
  }
})

// left: what still names the session after its removal, in the words of a failure.
export function removalVerdict(
  kind: 'claude' | 'codex',
  { found, left }: { found: boolean; left: string | null }
): CheckOutcome {
  const agent = agentName(kind)
  if (!found) return { state: 'failed', detail: t('selfcheck.removalNoLog', { agent }) }
  if (left !== null) return { state: 'failed', detail: left }
  return { state: 'passed', detail: t('selfcheck.removalPassed', { agent }) }
}

const claudeRemoval: SelfCheck = {
  id: 'session-removal-claude',
  agent: 'claude',
  run: (ctx) =>
    withOutsideLogin('claude', ctx, async ({ open, configDir, signal }) => {
      const { acp, sessionId } = await open('removal-claude')
      await acp.prompt(WARM_UP_PROMPT)
      await acp.dispose()
      signal.throwIfAborted()
      const home = await claudeHomeAt(configDir)
      const before = await claudeLogPaths([home], sessionId)
      signal.throwIfAborted()
      await removeProbeLog(home, sessionId)
      signal.throwIfAborted()
      const [path] = await claudeLogPaths([home], sessionId)
      return removalVerdict('claude', {
        found: before.some((file) => file.endsWith(`/${sessionId}.jsonl`)),
        left: path === undefined ? null : t('selfcheck.removalLeft', { path })
      })
    })
}

const codexRemoval: SelfCheck = {
  id: 'session-removal-codex',
  agent: 'codex',
  async run(ctx) {
    let cleanUp: (signal?: AbortSignal) => Promise<void> = async () => {}
    try {
      return await withOutsideLogin('codex', ctx, async ({ open, configDir, signal }) => {
        const codex = await findCliOnPath('codex', ctx.pathValue)
        if (!codex) throw new Error(t('errors.remove.codex.missing'))
        const { acp, sessionId, cwd } = await open('removal-codex')
        const codexHome = configDir ?? paths.codexBase()
        const app = { codex, codexHome, pathValue: ctx.pathValue, cwd, appVersion: 'selfcheck' }
        const remove = (signal?: AbortSignal): Promise<void> =>
          deleteCodexThread({ agent: 'codex', id: sessionId, codexHome }, { ...app, signal })
        cleanUp = remove
        await acp.prompt(WARM_UP_PROMPT)
        await acp.dispose()
        signal.throwIfAborted()
        const readable = async (): Promise<boolean> => {
          const rpc = await openCodexAppServer({ ...app, signal })
          try {
            return (await readThread(rpc, sessionId)) !== null
          } finally {
            await rpc.close()
          }
        }
        const found = await readable()
        await remove(signal)
        cleanUp = async () => {}
        const left = (await readable()) ? t('selfcheck.removalThread') : null
        return removalVerdict('codex', { found, left })
      })
    } catch (error) {
      // An adapter that would not stop still writes its thread.
      if (error instanceof ProcessGroupTerminationError) throw error
      try {
        // The ended check's own signal would stop this too. Quitting waits only briefly for it.
        await cleanUp(ctx.signal?.aborted ? AbortSignal.timeout(QUIT_CLEAN_UP_MS) : undefined)
      } catch (left) {
        if (left instanceof ProcessGroupTerminationError) throw left
        // The removal under check may be what failed, and then it fails the same way again.
        const messages = new Set([messageOf(error), messageOf(left)])
        throw new Error([...messages].join('; '), { cause: left })
      }
      throw error
    }
  }
}

// Only Moly's answer carries the space's id, and only a shell call's output counts: the probe also
// has Moly's MCP, whose overview tool would name the space without the command.
export function molyVerdict(updates: SessionUpdate[], space: Space, kind: AgentKind): CheckOutcome {
  const calls = updates.filter(
    (update) => update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update'
  )
  // Not every adapter tags its shell tool as execute; a command in the input marks it too.
  const isShell = ({ kind, rawInput }: (typeof calls)[number]): boolean =>
    kind === 'execute' ||
    (typeof rawInput === 'object' && rawInput !== null && 'command' in rawInput)
  const shell = new Set(calls.flatMap((call) => (isShell(call) ? [call.toolCallId] : [])))
  const output = JSON.stringify(calls.filter(({ toolCallId }) => shell.has(toolCallId)))
  const vars = { bin: agentName(kind), space: space.name }
  return output.includes(space.id)
    ? { state: 'passed', detail: t('selfcheck.molyAnswered', vars) }
    : { state: 'failed', detail: t('selfcheck.molyNoSpace', vars) }
}

const molyAnswers = (kind: AgentKind): SelfCheck => ({
  id: `moly-answers-${kind}`,
  agent: kind,
  run: (ctx) =>
    withCli(kind, ctx, async (open, signal) => {
      const bin = agentName(kind)
      const { molylabMcp } = ctx
      if (!molylabMcp) return { state: 'failed', detail: t('selfcheck.molyNoServer', { bin }) }
      const state = ctx.state()
      const { targets, logins } = spaceTargets({ ...ctx, state }, state.spaces, kind)
      const [target] = targets
      if (!target) {
        const detail = noLoginReason(kind, logins, t('selfcheck.molyNoAccount', { bin }))
        return { state: 'skipped', detail }
      }
      const {
        space,
        accountIds: [accountId]
      } = target
      const issued: string[] = []
      const revokeAll = (): void => {
        for (const sessionId of issued.splice(0)) molylabMcp.revoke(sessionId)
      }
      // The check's end aborts the signal, a timeout included, before the prompt below settles.
      signal.addEventListener('abort', revokeAll, { once: true })
      // The probe session is only in the check's copy of the state, so Moly learns its space here.
      const bound: LaunchDeps['molylabMcp'] = {
        issueToken: (sessionId, o) => {
          issued.push(sessionId)
          return molylabMcp.issueToken(sessionId, { ...o, spaceId: space.id })
        },
        revoke: (sessionId) => molylabMcp.revoke(sessionId)
      }
      try {
        const session = await open(
          kind,
          `moly-${kind}`,
          spaceSetup(state, space, kind, accountId, bound)
        )
        await session.acp.prompt(MOLY_PROMPT)
        return molyVerdict(session.updates, space, kind)
      } finally {
        revokeAll()
      }
    })
})

export const SELF_CHECKS: SelfCheck[] = [
  claudeRemoval,
  codexRemoval,
  peerRefused,
  listAgentsDenied,
  configOptionsPresent('claude'),
  configOptionsPresent('codex'),
  identityEnv,
  limitEvent,
  signInPrompt('github'),
  signInPrompt('claude'),
  molyAnswers('claude'),
  molyAnswers('grok'),
  molyAnswers('codex')
]
