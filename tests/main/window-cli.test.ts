import { fileURLToPath } from 'node:url'
import { expect, it, vi } from 'vitest'
import { runWindowCli } from '../../src/main/limits/window-cli'
import { t } from '../../src/renderer/src/strings/t'

const fixture = fileURLToPath(new URL('../fixtures/fake-window-message.mjs', import.meta.url))
const fake = { command: process.execPath, args: [fixture] }
const options = (): Parameters<typeof runWindowCli>[2] => ({
  cwd: fileURLToPath(new URL('../fixtures/', import.meta.url)),
  env: {},
  signal: new AbortController().signal
})
it('discards stdout and stderr from the fake agent and returns no reply', async () => {
  const log = vi.spyOn(console, 'log')
  const error = vi.spyOn(console, 'error')
  try {
    expect(await runWindowCli(fake, [], options())).toBeUndefined()
    expect(log).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
  } finally {
    log.mockRestore()
    error.mockRestore()
  }
})
it('reports nonzero exits and spawn failures without exposing CLI output', async () => {
  await expect(runWindowCli(fake, ['--fail'], options())).rejects.toThrow(
    t('limits.windowStartFailed')
  )
  await expect(
    runWindowCli({ command: '/missing/fake-agent', args: [] }, [], options())
  ).rejects.toThrow(t('limits.windowStartFailed'))
})
it('does not start an already-cancelled run', async () => {
  await expect(
    runWindowCli(fake, [], { ...options(), signal: AbortSignal.abort() })
  ).rejects.toThrow()
})

it('stops the fake process group when an in-flight run is cancelled', async () => {
  const controller = new AbortController()
  const pending = runWindowCli(fake, [], {
    ...options(),
    signal: controller.signal
  })
  controller.abort()
  await expect(pending).rejects.toThrow(t('limits.windowStartFailed'))
})
