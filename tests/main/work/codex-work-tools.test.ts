import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LoopbackServer } from '../../../src/main/comms/loopback-server'
import { MolylabMcp } from '../../../src/main/comms/molylab-mcp'
import { buildSessionLaunch, prepareSessionLaunch } from '../../../src/main/launch'
import { StateStore } from '../../../src/main/store'
import { ChecksFiles } from '../../../src/main/work/checks-files'
import { SkillStats } from '../../../src/main/work/skill-stats'
import { WorkTools } from '../../../src/main/work/work-tools'
import { sessionOf, taskOf } from '../../fixtures/session'
import { systemPath } from '../../fixtures/platform'

vi.mock('electron', () => ({ app: { getPath: () => '/app/data' } }))

const FAKE_APP_SERVER = resolve('tests/fixtures/fake-codex-app-server.mjs')
let root: string
let server: LoopbackServer
let store: StateStore
let codex: ChildProcessWithoutNullStreams | undefined

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'moly-codex-work-'))
  store = new StateStore(join(root, 'state.json'))
  store.update((state) => {
    state.projects.push({
      id: 'project',
      spaceId: state.spaces[0].id,
      name: 'Repo',
      slug: 'repo',
      repoPath: '/repo',
      secrets: [],
      overrides: {}
    })
    state.tasks.push(taskOf('task'))
    state.sessions.push(
      sessionOf('s1', {
        taskId: 'task',
        agent: 'codex',
        skillFlow: { name: 'Build flow', skills: ['review'] }
      })
    )
  })
  server = new LoopbackServer()
  await server.start()
})
afterEach(async () => {
  if (codex && codex.exitCode === null) {
    const exited = once(codex, 'exit')
    codex.kill()
    await exited
  }
  await server.stop()
  await store.flush().catch(() => undefined)
  await rm(root, { recursive: true, force: true })
})

async function codexAppServer(): Promise<(method: string, params: unknown) => Promise<unknown>> {
  const mcp = new MolylabMcp({ server, store, sessions: { transcriptSnapshot: () => [] } })
  new WorkTools({
    store,
    checks: new ChecksFiles(store.checksDirectory),
    stats: new SkillStats(store.checksDirectory),
    checkers: { start: async () => {}, reported: async () => {} },
    head: async () => null
  }).register(mcp)
  const state = store.get()
  const inputs = await prepareSessionLaunch(state, 's1', {
    baseEnv: { PATH: systemPath() },
    readSecret: async () => null,
    readAccountConfig: async () => ({ file: '', names: [] }),
    hasRemote: async () => false,
    repoBaseRef: async () => 'refs/heads/main',
    exists: () => true,
    worktreeGitDirs: async () => null,
    molylabMcp: mcp
  })
  const { env } = buildSessionLaunch(state, 's1', inputs)
  codex = spawn(process.execPath, [FAKE_APP_SERVER], {
    env: { CODEX_HOME: root, CODEX_CONFIG: env.CODEX_CONFIG }
  })
  const replies = new Map<
    number,
    (reply: { result?: unknown; error?: { message: string } }) => void
  >()
  createInterface({ input: codex.stdout }).on('line', (line) => {
    const reply = JSON.parse(line) as { id: number; result?: unknown; error?: { message: string } }
    replies.get(reply.id)?.(reply)
  })
  let next = 0
  return (method, params) => {
    const id = ++next
    const answered = new Promise<unknown>((done, fail) =>
      replies.set(id, (reply) =>
        reply.error ? fail(new Error(reply.error.message)) : done(reply.result)
      )
    )
    codex?.stdin.write(
      `${JSON.stringify({ id, method: 'fake/mcp', params: { server: 'molylab', method, params } })}\n`
    )
    return answered
  }
}

it('Codex gets the work item tools from its session config and a report is accepted', async () => {
  const call = await codexAppServer()
  const { tools } = (await call('tools/list', {})) as { tools: { name: string }[] }
  expect(tools.map(({ name }) => name)).toEqual(
    expect.arrayContaining([
      'start_work',
      'work_built',
      'report_check',
      'report_fixes',
      'work_status'
    ])
  )
  const tool = async (name: string, args: object): Promise<unknown> => {
    const result = (await call('tools/call', { name, arguments: args })) as {
      isError?: boolean
      content: { text: string }[]
    }
    expect(result.isError).toBeFalsy()
    return JSON.parse(result.content[0].text)
  }
  await tool('start_work', { title: 'Add a dark theme' })
  await tool('work_built', { item: 'W1' })
  expect(
    await tool('report_check', { item: 'W1', step: 'review', fresh: true, findings: [] })
  ).toMatchObject({ state: 'done', stepsLeft: [] })
  expect(store.get().sessions[0].work?.items[0]).toMatchObject({
    state: 'done',
    steps: [{ skill: 'review', status: 'passed', findings: 0 }]
  })
})
