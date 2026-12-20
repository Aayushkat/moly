import { describe, expect, it } from 'vitest'
import {
  detectChannel,
  latestVersionCommand,
  parseBrewVersion,
  parseVersion,
  updateCommand,
  updateFailureReason
} from '../../src/main/agents/cli-channel'
import { t } from '../../src/renderer/src/strings/t'

const NPM_MAC = '/opt/homebrew/lib/node_modules'
const NPM_WIN = 'C:\\Users\\Ann\\AppData\\Roaming\\npm'

describe('detectChannel', () => {
  it('reads an npm global install and its prefix from the package folder on macOS', () => {
    expect(
      detectChannel(
        'claude',
        '/opt/homebrew/bin/claude',
        `${NPM_MAC}/@anthropic-ai/claude-code/cli.js`,
        'mac'
      )
    ).toEqual({ kind: 'npm', prefix: '/opt/homebrew' })
    expect(
      detectChannel(
        'codex',
        '/Users/ann/.nvm/versions/node/v22.1.0/bin/codex',
        '/Users/ann/.nvm/versions/node/v22.1.0/lib/node_modules/@openai/codex/bin/codex.js',
        'mac'
      )
    ).toEqual({ kind: 'npm', prefix: '/Users/ann/.nvm/versions/node/v22.1.0' })
  })

  it('reads an npm global install from the script behind a Windows launcher', () => {
    const script = `${NPM_WIN}\\node_modules\\@openai\\codex\\bin\\codex.js`
    expect(detectChannel('codex', script, script, 'windows')).toEqual({
      kind: 'npm',
      prefix: NPM_WIN
    })
    expect(detectChannel('codex', script.toLowerCase(), script.toLowerCase(), 'windows')).toEqual({
      kind: 'npm',
      prefix: NPM_WIN.toLowerCase()
    })
  })

  it("reads only npm's own prefix folder on Windows, not a project or a pnpm store", () => {
    const project = 'C:\\proj\\node_modules\\@openai\\codex\\bin\\codex.js'
    expect(detectChannel('codex', project, project, 'windows')).toEqual({ kind: 'unknown' })
    const pnpm =
      'C:\\Users\\Ann\\AppData\\Local\\pnpm\\global\\5\\node_modules\\.pnpm\\@openai+codex@0.179.0\\node_modules\\@openai\\codex\\bin\\codex.js'
    expect(detectChannel('codex', pnpm, pnpm, 'windows')).toEqual({ kind: 'unknown' })
    const nested = `${NPM_WIN}\\node_modules\\x\\node_modules\\@openai\\codex\\bin\\codex.js`
    expect(detectChannel('codex', nested, nested, 'windows')).toEqual({ kind: 'unknown' })
  })

  it("does not take the other agent's package, or a project's node_modules on macOS, for a global one", () => {
    expect(
      detectChannel('codex', '/x/bin/codex', `${NPM_MAC}/@anthropic-ai/claude-code/cli.js`, 'mac')
    ).toEqual({ kind: 'unknown' })
    expect(
      detectChannel(
        'codex',
        '/p/node_modules/.bin/codex',
        '/p/node_modules/@openai/codex/bin/codex.js',
        'mac'
      )
    ).toEqual({ kind: 'unknown' })
    const pnpm =
      '/Users/ann/Library/pnpm/global/5/node_modules/.pnpm/@openai+codex@1/node_modules/@openai/codex/bin/codex.js'
    expect(detectChannel('codex', pnpm, pnpm, 'mac')).toEqual({ kind: 'unknown' })
  })

  it('reads a Homebrew formula and a cask with its name', () => {
    expect(
      detectChannel(
        'codex',
        '/opt/homebrew/bin/codex',
        '/opt/homebrew/Cellar/codex/0.179.0/bin/codex',
        'mac'
      )
    ).toEqual({ kind: 'brew', name: 'codex', cask: false })
    expect(
      detectChannel(
        'claude',
        '/opt/homebrew/bin/claude',
        '/opt/homebrew/Caskroom/claude-code/2.1.352/claude',
        'mac'
      )
    ).toEqual({ kind: 'brew', name: 'claude-code', cask: true })
  })

  it('reads Homebrew before node_modules, as a formula can carry its own', () => {
    expect(
      detectChannel(
        'codex',
        '/opt/homebrew/bin/codex',
        '/opt/homebrew/Cellar/codex/0.179.0/libexec/lib/node_modules/@openai/codex/bin/codex.js',
        'mac'
      )
    ).toEqual({ kind: 'brew', name: 'codex', cask: false })
  })

  it('refuses a Homebrew folder name that is not a plain formula name', () => {
    expect(
      detectChannel('claude', '/x/claude', '/opt/homebrew/Cellar/-x/1/bin/claude', 'mac')
    ).toEqual({ kind: 'unknown' })
  })

  it("reads Claude's native install from its versions folder", () => {
    expect(
      detectChannel(
        'claude',
        '/Users/ann/.local/bin/claude',
        '/Users/ann/.local/share/claude/versions/2.1.352',
        'mac'
      )
    ).toEqual({ kind: 'native' })
    const exe = 'C:\\Users\\Ann\\.local\\bin\\claude.exe'
    expect(detectChannel('claude', exe, exe, 'windows')).toEqual({ kind: 'native' })
    expect(
      detectChannel(
        'claude',
        exe,
        'C:\\Users\\Ann\\.local\\share\\claude\\versions\\2.1.352\\claude.exe',
        'windows'
      )
    ).toEqual({ kind: 'native' })
  })

  it('leaves any other place unknown, Codex installers included', () => {
    expect(
      detectChannel('claude', '/usr/local/bin/claude', '/usr/local/bin/claude', 'mac')
    ).toEqual({
      kind: 'unknown'
    })
    const codex = 'C:\\Users\\Ann\\AppData\\Local\\Programs\\OpenAI\\Codex\\bin\\codex.exe'
    expect(detectChannel('codex', codex, codex, 'windows')).toEqual({ kind: 'unknown' })
    expect(
      detectChannel('codex', '/Users/ann/.local/bin/codex', '/Users/ann/.local/bin/codex', 'mac')
    ).toEqual({ kind: 'unknown' })
  })
})

describe('commands per channel', () => {
  const npm = { kind: 'npm', prefix: '/opt/homebrew' } as const
  const formula = { kind: 'brew', name: 'codex', cask: false } as const
  const cask = { kind: 'brew', name: 'claude-code', cask: true } as const

  it('asks each channel for the newest version', () => {
    expect(latestVersionCommand('claude', npm)).toEqual({
      tool: 'npm',
      args: ['view', '@anthropic-ai/claude-code', 'version']
    })
    expect(latestVersionCommand('codex', formula)).toEqual({
      tool: 'brew',
      args: ['info', '--json=v2', 'codex']
    })
    expect(latestVersionCommand('claude', cask)).toEqual({
      tool: 'brew',
      args: ['info', '--json=v2', '--cask', 'claude-code']
    })
    expect(latestVersionCommand('claude', { kind: 'native' })).toBeNull()
    expect(latestVersionCommand('claude', { kind: 'unknown' })).toBeNull()
  })

  it('updates through the channel it came from, never by shell text', () => {
    expect(updateCommand('codex', npm)).toEqual({
      tool: 'npm',
      args: ['install', '-g', '--prefix', '/opt/homebrew', '@openai/codex@latest']
    })
    expect(updateCommand('codex', formula)).toEqual({
      tool: 'brew',
      args: ['upgrade', 'codex']
    })
    expect(updateCommand('claude', cask)).toEqual({
      tool: 'brew',
      args: ['upgrade', '--cask', 'claude-code']
    })
    expect(updateCommand('claude', { kind: 'native' })).toEqual({ tool: 'cli', args: ['update'] })
    expect(updateCommand('claude', { kind: 'unknown' })).toBeNull()
  })
})

describe('versions from remote text', () => {
  it('accepts x.y.z alone', () => {
    expect(parseVersion('2.1.352\n')).toBe('2.1.352')
    for (const text of [
      '',
      '2.1',
      '2.1.352-beta.1',
      'v2.1.352',
      '2.1.352; rm -rf /',
      '1.2.3\n4.5.6'
    ]) {
      expect(parseVersion(text)).toBeNull()
    }
  })

  it("reads brew's stable formula version and its cask version", () => {
    const formula = JSON.stringify({ formulae: [{ versions: { stable: '0.179.0' } }], casks: [] })
    const cask = JSON.stringify({ formulae: [], casks: [{ version: '2.1.352' }] })
    expect(parseBrewVersion(formula, false)).toBe('0.179.0')
    expect(parseBrewVersion(cask, true)).toBe('2.1.352')
    expect(parseBrewVersion(cask, false)).toBeNull()
  })

  it('reads nothing from brew output that is not the expected shape or version', () => {
    expect(parseBrewVersion('not json', false)).toBeNull()
    expect(parseBrewVersion('{}', true)).toBeNull()
    expect(parseBrewVersion('{"casks":[{"version":"2.1.352,abc"}]}', true)).toBeNull()
    expect(parseBrewVersion('{"formulae":[{"versions":{"stable":7}}]}', false)).toBeNull()
  })
})

describe('updateFailureReason', () => {
  const npm = { kind: 'npm', prefix: '/opt/homebrew' } as const

  it('names the folder npm could not write to', () => {
    const stderr = [
      'npm error code EACCES',
      'npm error syscall mkdir',
      'npm error path /opt/homebrew/lib/node_modules/@openai',
      "npm error Error: EACCES: permission denied, mkdir '/opt/homebrew/lib/node_modules/@openai'",
      'npm error A complete log of this run can be found in: /Users/ann/.npm/_logs/x.log'
    ].join('\n')
    expect(updateFailureReason(npm, 243, stderr)).toBe(
      'npm could not write to /opt/homebrew/lib/node_modules/@openai: permission denied'
    )
  })

  it('finds the folder in the quoted error, then falls back to the prefix', () => {
    expect(
      updateFailureReason(npm, 243, "Error: EACCES: permission denied, mkdir '/opt/homebrew/lib'")
    ).toBe('npm could not write to /opt/homebrew/lib: permission denied')
    expect(updateFailureReason(npm, 243, 'npm error code EACCES')).toBe(
      'npm could not write to /opt/homebrew: permission denied'
    )
  })

  it("is the last stderr line otherwise, skipping npm's pointer to its log", () => {
    expect(
      updateFailureReason(
        npm,
        1,
        'npm error code E404\nnpm error 404 Not Found\nnpm error A complete log of this run can be found in: /x.log\n'
      )
    ).toBe('npm error 404 Not Found')
    expect(
      updateFailureReason({ kind: 'brew', name: 'codex', cask: false }, 1, 'Error: no bottle\n\n')
    ).toBe('Error: no bottle')
  })

  it('reads a denied write on Windows (EPERM) and in older npm output', () => {
    expect(
      updateFailureReason(
        npm,
        4048,
        "npm error code EPERM\nnpm error path C:\\Users\\Ann\\AppData\\Roaming\\npm\\node_modules\\@openai\nnpm error Error: EPERM: operation not permitted, mkdir 'x'"
      )
    ).toBe(
      'npm could not write to C:\\Users\\Ann\\AppData\\Roaming\\npm\\node_modules\\@openai: permission denied'
    )
    expect(
      updateFailureReason(
        npm,
        243,
        'npm ERR! code EACCES\nnpm ERR! path /usr/local/lib/node_modules\nnpm ERR! Error: EACCES: permission denied, mkdir'
      )
    ).toBe('npm could not write to /usr/local/lib/node_modules: permission denied')
  })

  it('does not call a file in use a permission problem', () => {
    const stderr = [
      'npm error code EPERM',
      'npm error syscall unlink',
      'npm error path C:\\Users\\Ann\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\bin\\codex.exe',
      "npm error Error: EPERM: operation not permitted, unlink 'C:\\x\\codex.exe'",
      'npm error A complete log of this run can be found in: C:\\x\\_logs\\y-debug-0.log'
    ].join('\n')
    expect(updateFailureReason(npm, 4048, stderr)).toBe(
      "npm error Error: EPERM: operation not permitted, unlink 'C:\\x\\codex.exe'"
    )
  })

  it('skips the two-line log pointer of older npm', () => {
    expect(
      updateFailureReason(
        npm,
        1,
        'npm ERR! 404 Not Found\n\nnpm ERR! A complete log of this run can be found in:\nnpm ERR!     /Users/ann/.npm/_logs/2024-01-01T00_00_00_000Z-debug-0.log\n'
      )
    ).toBe('npm ERR! 404 Not Found')
  })

  it('does not read EACCES as a permission problem outside npm', () => {
    expect(updateFailureReason({ kind: 'native' }, 1, 'EACCES while writing')).toBe(
      'EACCES while writing'
    )
  })

  it('falls back to the exit code when stderr is empty', () => {
    expect(updateFailureReason(npm, 7, '  \n')).toBe(t('cliUpdate.exitCode', { code: 7 }))
  })
})
