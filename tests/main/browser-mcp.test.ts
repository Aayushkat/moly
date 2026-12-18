import { execFile, fork } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { build } from 'esbuild'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { browserMcpServer, driverArgs } from '../../src/main/preview/browser-mcp'

const input = {
  endpoint: 'ws://127.0.0.1:1234/previews/session/cdp',
  token: 'test-credential',
  nodePath: process.execPath,
  launcherPath: '/launcher.js',
  binPath: '/driver.js'
}
let dir: string
let path: string
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'moly-launcher-'))
  const outfile = join(dir, 'launcher.cjs')
  await build({
    entryPoints: ['src/main/preview/driver-launcher.ts'],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'cjs'
  })
  await writeFile(
    join(dir, 'stub.mjs'),
    `process.send({ argv: process.argv, clean: !Object.keys(process.env).some(k => k === 'GH_TOKEN' || k === 'MOLY_PREVIEW_TOKEN' || k.startsWith('MOLY_SECRET_')) }); process.on('message', () => process.exit(0))`
  )
  path = outfile
})
afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true })
})

it('browserMcpServer uses only the launcher as argv and supplies all driver env', () => {
  expect(browserMcpServer(input)).toEqual({
    name: 'preview',
    command: process.execPath,
    args: ['/launcher.js'],
    env: Object.entries({
      ELECTRON_RUN_AS_NODE: '1',
      CHROME_DEVTOOLS_MCP_NO_CONFIG_DISCOVERY: '1',
      CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS: '1',
      CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS: '1',
      MOLY_PREVIEW_BIN: input.binPath,
      MOLY_PREVIEW_WS: input.endpoint,
      MOLY_PREVIEW_TOKEN: input.token
    }).map(([name, value]) => ({ name, value }))
  })
})

it('driverArgs includes the authorization header and disables statistics and crux', () => {
  expect(driverArgs(input.endpoint, 't')).toEqual([
    '--wsEndpoint',
    input.endpoint,
    '--wsHeaders',
    '{"Authorization":"Bearer t"}',
    '--no-usage-statistics',
    '--no-performance-crux'
  ])
})

it.each([false, true])('launcher protects credentials (placeholder=%s)', async (placeholder) => {
  const token = randomBytes(32).toString('base64url')
  const child = fork(path, [], {
    silent: true,
    env: {
      MOLY_PREVIEW_WS: input.endpoint,
      MOLY_PREVIEW_BIN: join(path, '..', 'stub.mjs'),
      GH_TOKEN: 'gh-test',
      MOLY_PREVIEW_TOKEN: placeholder ? '${MOLY_SECRET_3}' : token,
      ...(placeholder ? { MOLY_SECRET_3: token } : {})
    }
  })
  try {
    const [message] = await once(child, 'message')
    expect(
      JSON.stringify(message.argv) ===
        JSON.stringify([process.execPath, ...driverArgs(input.endpoint, token)])
    ).toBe(true)
    expect(message.clean).toBe(true)
    const { stdout } = await promisify(execFile)('ps', [
      '-ww',
      '-o',
      'args=',
      '-p',
      String(child.pid)
    ])
    expect(stdout.includes(token) || stdout.includes('Bearer')).toBe(false)
  } finally {
    const exited = once(child, 'exit')
    child.kill()
    await exited
  }
})

it.each(['MOLY_PREVIEW_BIN', 'MOLY_PREVIEW_WS', 'MOLY_PREVIEW_TOKEN'])(
  'launcher reports missing %s with exit 2',
  async (missing) => {
    const env: NodeJS.ProcessEnv = {
      MOLY_PREVIEW_BIN: input.binPath,
      MOLY_PREVIEW_WS: input.endpoint,
      MOLY_PREVIEW_TOKEN: '${MOLY_SECRET_3}'
    }
    if (missing !== 'MOLY_PREVIEW_TOKEN') {
      env.MOLY_PREVIEW_TOKEN = 'test'
      delete env[missing]
    }
    const child = fork(path, [], { silent: true, env })
    let stderr = ''
    child.stderr?.on('data', (data) => {
      stderr += String(data)
    })
    const [code] = await once(child, 'exit')
    expect(code).toBe(2)
    expect(stderr.trim()).toBe(`preview launcher: ${missing} missing`)
  }
)
