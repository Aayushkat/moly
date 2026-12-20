import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import { AcpSession } from '../../src/main/agents/acp-session'
import { FAKE_AGENT, fakeAgentCommand } from '../fixtures/fake-agent-command'

const dirs: string[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

it('starts the fake agent from a path with spaces and non-Latin letters', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'moly агент test '))
  dirs.push(dir)
  // The launcher imports the fake agent in place, so `ws` still resolves from the repository.
  const launcher = join(dir, 'launcher ü.mjs')
  writeFileSync(launcher, `import ${JSON.stringify(pathToFileURL(FAKE_AGENT).href)}\n`)
  vi.stubEnv('MOLY_AGENT_COMMAND', fakeAgentCommand(launcher))

  const session = await AcpSession.spawn({
    kind: 'claude',
    cwd: dir,
    pathValue: process.env['PATH'] ?? '',
    nodeRunner: process.execPath,
    baseEnv: process.env,
    onPermission: () => Promise.reject(new Error('Unexpected permission request'))
  })
  try {
    await session.initialize()
    expect(session.initializeResponse?.protocolVersion).toBe(1)
  } finally {
    await session.dispose()
  }
})
