import { describe, expect, it } from 'vitest'
import {
  signInCommand,
  readSignInPage,
  grokSignedInEmail,
  pastedCodeLine,
  failureDetail,
  signInVerdict,
  signInText
} from '../../src/main/accounts/sign-in'
import { defaultState } from '../../src/main/store'
import { sessionOf } from '../fixtures/session'

const gh =
  '\n! First copy your one-time code: ABCD-1234\nOpen this URL to continue in your web browser: https://github.com/login/device\n'
const claudeSameLine = (url: string): string => `If the browser didn't open, visit: ${url}\n`
const claudeNextLine = (url: string): string => `If the browser didn't open, visit:\n${url}\n`
const claudeCom = 'https://claude.com/cai/oauth/authorize?state=fake'
const claudeAi = 'https://claude.ai/oauth/authorize?state=fake'
const codex =
  'If your browser did not open, navigate to this URL to authenticate:\n\nhttps://auth.openai.com/oauth/authorize?state=fake\n'

describe('signInCommand', () => {
  it('isolates gh global config, keeps workflow scope and closes stdin', () => {
    expect(signInCommand('github', '/a b', 'mac')).toEqual({
      args: [
        'auth',
        'login',
        '--hostname',
        'github.com',
        '--git-protocol',
        'https',
        '--web',
        '--scopes',
        'workflow'
      ],
      env: {
        GH_CONFIG_DIR: '/a b',
        GIT_CONFIG_GLOBAL: '/a b/login.gitconfig',
        GH_PROMPT_DISABLED: '1'
      },
      stdin: 'ignore',
      pageStream: 'stderr'
    })
  })
  it('takes a token over stdin and never in the arguments', () => {
    const { args, stdin } = signInCommand('github', '/a', 'mac', true)
    expect(args).toEqual([
      'auth',
      'login',
      '--hostname',
      'github.com',
      '--git-protocol',
      'https',
      '--with-token'
    ])
    expect(stdin).toBe('pipe')
  })
  it('runs Claude official login with a fallback pipe and updater disabled', () => {
    expect(signInCommand('claude', '/a', 'mac')).toEqual({
      args: ['auth', 'login', '--claudeai'],
      env: { CLAUDE_CONFIG_DIR: '/a', DISABLE_AUTOUPDATER: '1' },
      stdin: 'pipe',
      pageStream: 'stdout'
    })
  })
  it('runs Codex official browser login', () => {
    expect(signInCommand('codex', '/a', 'mac')).toEqual({
      args: ['login'],
      env: { CODEX_HOME: '/a' },
      stdin: 'ignore',
      pageStream: 'stderr'
    })
  })
  it('moves only HOME for a Grok sign-in on the Mac', () => {
    expect(signInCommand('grok', '/a', 'mac').env).toStrictEqual({ GROK_HOME: '/a', HOME: '/a' })
  })
  it('moves the Windows profile for a Grok sign-in but leaves AppData to the browser', () => {
    const dir = 'C:\\Users\\u\\molylab\\accounts\\grok\\a1'
    expect(signInCommand('grok', dir, 'windows').env).toStrictEqual({
      GROK_HOME: dir,
      HOME: dir,
      USERPROFILE: dir,
      HOMEDRIVE: 'C:',
      HOMEPATH: '\\Users\\u\\molylab\\accounts\\grok\\a1'
    })
  })
})
describe('readSignInPage', () => {
  it('reads the Grok page and refuses another host', () => {
    const page = 'https://auth.x.ai/oauth2/authorize?state=fake'
    expect(readSignInPage('grok', `Open ${page}\n`)).toEqual({ code: null, url: page })
    expect(() =>
      readSignInPage('grok', 'Open https://example.com/oauth2/authorize?x=1\n')
    ).toThrow()
    expect(() =>
      readSignInPage('grok', 'Open https://auth.x.ai.evil.com/oauth2/authorize?x=1\n')
    ).toThrow('Unexpected sign-in address from grok: auth.x.ai.evil.com')
  })
  it('reads the code from gh that has already copied it', () => {
    const copied =
      '\n! One-time code (ABCD-1234) copied to clipboard\nOpen this URL to continue in your web browser: https://github.com/login/device\n'
    expect(readSignInPage('github', copied)).toEqual({
      code: 'ABCD-1234',
      url: 'https://github.com/login/device'
    })
  })
  it('reads gh only when both code and complete page are present', () => {
    expect(readSignInPage('github', '\n')).toBeNull()
    expect(readSignInPage('github', gh)).toEqual({
      code: 'ABCD-1234',
      url: 'https://github.com/login/device'
    })
  })
  it.each([
    ['claude', claudeSameLine(claudeCom), claudeCom],
    ['claude', claudeNextLine(claudeAi), claudeAi],
    ['codex', codex, 'https://auth.openai.com/oauth/authorize?state=fake']
  ] as const)('reads %s only after the URL line ends', (kind, output, url) => {
    expect(readSignInPage(kind, output.slice(0, -1))).toBeNull()
    expect(readSignInPage(kind, output)).toEqual({ code: null, url })
    expect(readSignInPage(kind, '\x1b[32m' + output.replace('\n', '\x1b[0m\n'))).toEqual({
      code: null,
      url
    })
  })
  it('waits for the Claude address on the next line to be complete', () => {
    const output = claudeNextLine(claudeAi)
    expect(readSignInPage('claude', output.slice(0, output.indexOf('https:')))).toBeNull()
    expect(readSignInPage('claude', output.slice(0, output.indexOf('oauth')))).toBeNull()
  })
  describe.each([
    ['same-line', claudeSameLine],
    ['next-line', claudeNextLine]
  ])('on the %s Claude page', (_form, page) => {
    it.each([
      'https://example.com/a',
      'https://www.claude.ai/a',
      'https://claude.ai.evil.com/a',
      'https://evilclaude.ai/a',
      'http://claude.ai/a',
      'https://claude.ai:444/a',
      'https://evil@claude.ai/a',
      'https://:secret@claude.com/a',
      'garbage'
    ])('refuses unexpected address %s', (url) => {
      expect(() => readSignInPage('claude', page(url))).toThrow(
        'Unexpected sign-in address from claude:'
      )
    })
  })
})
it('validates the whole pasted code and bounds its length', () => {
  for (const code of ['abc', 'a#b c', '', '#b', 'a#', 'a#b#c', 'a'.repeat(4095) + '#b'])
    expect(() => pastedCodeLine(code)).toThrow('Paste the whole code from the sign-in page')
  expect(pastedCodeLine(' ok#state ')).toBe('ok#state\n')
})
it('sanitizes the last nonempty stderr line, falls back to stdout and bounds detail', () => {
  expect(
    failureDetail(
      {
        stderr:
          '\n\x1b[31mFailed ok#state ok state https://claude.com/a?q=secret#secret ' +
          'T'.repeat(40) +
          '\x1b[0m\n\n',
        stdout: 'ignored'
      },
      ['ok#state', 'ok', 'state']
    )
  ).toBe('Failed … … … https://claude.com/a …')
  expect(failureDetail({ stderr: '', stdout: 'x '.repeat(200) }, [])).toHaveLength(300)
  expect(failureDetail({ stderr: '', stdout: '' }, [])).toBeNull()
})
it('orders cancel, timeout, page failure, exit failure and probe', () => {
  const end = {
    aborted: true,
    timedOut: true,
    pageError: new Error('page failed'),
    exit: { code: 0, signal: null, tails: { stdout: '', stderr: '' } }
  }
  expect(signInVerdict(end)).toEqual({ status: 'cancelled' })
  end.aborted = false
  expect(signInVerdict(end)).toEqual({
    status: 'failed',
    message: 'Sign-in did not finish in time. Try again.'
  })
  end.timedOut = false
  expect(signInVerdict(end)).toEqual({ status: 'failed', message: 'page failed' })
  for (const exit of [
    { code: 1, signal: null },
    { code: 0, signal: 'SIGTERM' as const },
    { code: null, signal: null }
  ])
    expect(signInVerdict({ ...end, pageError: null, exit: { ...end.exit, ...exit } })).toEqual({
      status: 'failed',
      message: 'Sign-in ended before the account was signed in.'
    })
  expect(signInVerdict({ ...end, pageError: null, exit: null })).toEqual({
    status: 'failed',
    message: 'Sign-in ended before the account was signed in.'
  })
  expect(signInVerdict({ ...end, pageError: null })).toEqual({ status: 'probe' })
})

it('removes queries and fragments regardless of URL scheme casing', () => {
  expect(
    failureDetail({ stdout: '', stderr: 'Failed HTTPS://claude.com/a?code=private#private' }, [])
  ).toBe('Failed https://claude.com/a')
})

describe('grokSignedInEmail', () => {
  it('reads the last "Signed in as" line and returns null without one', () => {
    expect(
      grokSignedInEmail(
        'Opening browser…\nSigned in as old@example.com\nSigned in as new@example.com\n'
      )
    ).toBe('new@example.com')
    expect(grokSignedInEmail('Opening browser…\n')).toBeNull()
  })
})

it('signInText names the session account, or the vendor when it has none', () => {
  const state = defaultState()
  state.aiAccounts.push({
    id: 'a',
    vendor: 'codex',
    label: 'Work',
    configDir: '/a',
    email: null,
    createdAt: ''
  })
  expect(signInText(state, sessionOf('s', { agent: 'codex', accountId: 'a' }))).toBe(
    'Work needs to sign in again (Accounts).'
  )
  expect(signInText(state, sessionOf('s', { agent: 'grok' }))).toBe(
    'Grok needs to sign in again (Accounts).'
  )
})
