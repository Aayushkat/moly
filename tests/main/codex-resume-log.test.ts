import { afterEach, expect, it, vi } from 'vitest'
import { logCodexResume } from '../../src/main/codex/resume-log'

afterEach(() => vi.restoreAllMocks())

it.each([
  [new SyntaxError('private history text'), 'invalid history JSON'],
  [Object.assign(new Error('/private/account/token'), { code: 'EACCES' }), 'EACCES'],
  [new Error('Connection reset: secret credential'), 'connection'],
  [new Error('invalid_encrypted_content: private reasoning'), 'encrypted reasoning rejected']
])('logs the underlying failure category without error contents', (cause, reason) => {
  const info = vi.spyOn(console, 'info').mockImplementation(() => {})
  logCodexResume('retry failed', new Error('wrapper containing secrets', { cause }))
  expect(info).toHaveBeenCalledExactlyOnceWith('Codex resume check:', 'retry failed', reason)
})
