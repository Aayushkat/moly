import { expect, it } from 'vitest'
import { installerCommand, installOutcome } from '../../src/main/agents/cli-installers'
import { t } from '../../src/renderer/src/strings/t'

const POWERSHELL = 'D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
const FLAGS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command']
const ENV = { SYSTEMROOT: 'D:\\Win' }

function script(body: string): string {
  const report = '[Console]::Error.WriteLine($_.Exception.Message)'
  return `try { ${body} } catch [System.Net.WebException] { ${report}; exit 2 } catch { ${report}; exit 1 }`
}

it("runs each vendor's own installer in powershell.exe by its full path, without cmd.exe", () => {
  expect(installerCommand('claude', ENV)).toEqual({
    command: POWERSHELL,
    args: [...FLAGS, script('irm https://claude.ai/install.ps1 | iex')]
  })
  expect(installerCommand('grok', ENV)).toEqual({
    command: POWERSHELL,
    args: [...FLAGS, script('irm https://x.ai/cli/install.ps1 | iex')]
  })
})

it('answers no to every Codex installer prompt so it never waits', () => {
  expect(installerCommand('codex', ENV).args.at(-1)).toBe(
    `$env:CODEX_NON_INTERACTIVE = '1'; ${script('irm https://chatgpt.com/codex/install.ps1 | iex')}`
  )
})

it('finds PowerShell under C:\\Windows when SystemRoot is unset', () => {
  expect(installerCommand('claude', {}).command).toBe(
    'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
  )
})

it('is installed only when the installer succeeds and the CLI answers', () => {
  expect(installOutcome('claude', 0, 'Installation complete!', '2.1.0')).toEqual({
    kind: 'installed',
    version: '2.1.0'
  })
  expect(installOutcome('claude', 0, 'Installation complete!', null)).toEqual({
    kind: 'failed',
    reason: t('cliInstall.notFoundAfter', { agent: 'Claude' })
  })
  expect(
    installOutcome('claude', 1, 'Codex CLI 0.9.0 installed successfully.', '0.9.0')
  ).toMatchObject({
    kind: 'failed'
  })
})

it("gives the installer's last line as the reason it failed", () => {
  const output = [
    '==> We found an older Codex install at C:\\Users\\a\\AppData\\Local\\Programs\\OpenAI\\Codex\\bin',
    'WARNING: To continue, Codex needs to update the install at this path.',
    'Cannot replace older standalone install without confirmation: C:\\Users\\a\\AppData\\Local\\Programs\\OpenAI\\Codex\\bin',
    '',
    ''
  ].join('\r\n')
  expect(installOutcome('claude', 1, output, null)).toEqual({
    kind: 'failed',
    reason:
      'Cannot replace older standalone install without confirmation: C:\\Users\\a\\AppData\\Local\\Programs\\OpenAI\\Codex\\bin'
  })
})

it('names a download that could not reach its server in plain words, in any Windows language', () => {
  const output = "Le nom distant n'a pas pu être résolu: 'claude.ai'"
  expect(installOutcome('claude', 2, output, null)).toEqual({
    kind: 'failed',
    reason: t('cliInstall.network')
  })
})

it('falls back to the exit code when the installer printed nothing', () => {
  expect(installOutcome('claude', 3, ' \n', null)).toEqual({
    kind: 'failed',
    reason: t('cliInstall.exitCode', { code: 3 })
  })
})
