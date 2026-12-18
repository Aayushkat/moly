import { expect, it } from 'vitest'
import { updatedCli } from '../../src/shared/cli-versions'

const checked = { claude: '2.1.230', codex: '0.160.0' }

it('names the agent whose version changed since the last check', () => {
  expect(updatedCli({ ...checked, grok: null }, checked, null)).toBeNull()
  expect(updatedCli({ ...checked, claude: '2.1.231', grok: null }, checked, null)).toBe('claude')
  expect(updatedCli({ ...checked, codex: '0.161.0', grok: '1.0.80' }, checked, null)).toBe('codex')
  expect(updatedCli({ claude: '2.1.231', codex: '0.161.0', grok: null }, checked, null)).toBe(
    'both'
  )
})

it('does not call a first install or a removed agent an update', () => {
  expect(updatedCli({ ...checked, grok: null }, { claude: null, codex: null }, null)).toBeNull()
  expect(updatedCli({ claude: null, codex: '0.160.0', grok: null }, checked, null)).toBeNull()
})

it('stays closed until the versions change again', () => {
  const current = { claude: '2.1.231', codex: '0.160.0', grok: null }
  const closed = { claude: '2.1.231', codex: '0.160.0' }
  expect(updatedCli(current, checked, closed)).toBeNull()
  expect(updatedCli({ ...current, claude: '2.1.232' }, checked, closed)).toBe('claude')
})
