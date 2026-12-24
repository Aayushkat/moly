import { stripVTControlCharacters } from 'node:util'
import { join } from 'node:path'
import type { AccountKind, AppState, Session, Vendor } from '../../shared/types'
import type { Platform } from '../../shared/platform'
import { profileEnv } from '../env/home-env'
import { codexAuthStoreArgs } from '../codex/auth-store'
import { splitLines } from '../../shared/lines'
import { t } from '../../renderer/src/strings/t'

export function signInText(state: AppState, session: Session): string {
  const label =
    state.aiAccounts.find((a) => a.id === session.accountId)?.label ?? t(`vendor.${session.agent}`)
  return t('limitPause.signIn', { label })
}

export type SignInStream = 'stdout' | 'stderr'
export interface SignInCommand {
  args: string[]
  env: Record<string, string>
  stdin: 'pipe' | 'ignore'
  pageStream: SignInStream | 'any'
}
export interface SignInPage {
  url: string
  code: string | null
}
export interface SignInExit {
  code: number | null
  signal: NodeJS.Signals | null
  tails: Record<SignInStream, string>
}
export interface SignInEnd {
  aborted: boolean
  timedOut: boolean
  pageError: Error | null
  exit: SignInExit | null
}
export type SignInVerdict =
  { status: 'cancelled' } | { status: 'failed'; message: string } | { status: 'probe' }

export function signInCommand(
  kind: AccountKind,
  dir: string,
  platform: Platform,
  withGhToken = false
): SignInCommand {
  switch (kind) {
    case 'github':
      return {
        args: [
          'auth',
          'login',
          '--hostname',
          'github.com',
          '--git-protocol',
          'https',
          ...(withGhToken ? ['--with-token'] : ['--web', '--scopes', 'workflow'])
        ],
        env: {
          GH_CONFIG_DIR: dir,
          GIT_CONFIG_GLOBAL: join(dir, 'login.gitconfig'),
          GH_PROMPT_DISABLED: '1'
        },
        stdin: withGhToken ? 'pipe' : 'ignore',
        pageStream: 'stderr'
      }
    case 'claude':
      return {
        args: ['auth', 'login', '--claudeai'],
        env: { CLAUDE_CONFIG_DIR: dir, DISABLE_AUTOUPDATER: '1' },
        stdin: 'pipe',
        pageStream: 'stdout'
      }
    case 'codex':
      return {
        args: [...codexAuthStoreArgs(platform), 'login'],
        env: { CODEX_HOME: dir },
        stdin: 'ignore',
        pageStream: 'stderr'
      }
    case 'grok':
      return {
        args: ['login', '--oauth'],
        // Only the profile moves: the browser the sign-in opens keeps the user's own AppData.
        env: { GROK_HOME: dir, ...profileEnv(dir, platform) },
        stdin: 'ignore',
        pageStream: 'any'
      }
  }
}

export function cliName(kind: AccountKind): 'gh' | Vendor {
  return kind === 'github' ? 'gh' : kind
}

const HOSTS: Record<AccountKind, readonly string[]> = {
  github: ['github.com'],
  claude: ['claude.com', 'claude.ai'],
  codex: ['auth.openai.com'],
  grok: ['auth.x.ai']
}

export function readSignInPage(kind: AccountKind, output: string): SignInPage | null {
  const clean = stripVTControlCharacters(output)
  const lines = clean.slice(0, clean.lastIndexOf('\n') + 1)
  const pattern = {
    github: /Open this URL to continue in your web browser: (\S+)/,
    claude: /If the browser didn't open, visit:\s+(\S+)/,
    codex: /navigate to this URL to authenticate:\s+(\S+)/,
    grok: /(https?:\/\/\S+\/oauth2\/authorize\S*)/
  }[kind]
  const candidate = pattern.exec(lines)?.[1]
  // gh that copies the code itself prints "One-time code (ABCD-1234) copied to clipboard".
  const code =
    kind === 'github' ? /one-time code:? \(?([A-Z0-9]{4}-[A-Z0-9]{4})/i.exec(lines)?.[1] : null
  if (!candidate || (kind === 'github' && !code)) return null
  const url = URL.parse(candidate)
  if (
    !url ||
    url.protocol !== 'https:' ||
    !HOSTS[kind].includes(url.host) ||
    url.username ||
    url.password
  ) {
    throw new Error(t('errors.signInAddress', { bin: cliName(kind), host: url?.host ?? '?' }))
  }
  return { url: candidate, code: code ?? null }
}

export function grokSignedInEmail(stdout: string): string | null {
  const matches = [
    ...stripVTControlCharacters(stdout).matchAll(/Signed in as (\S+@\S+?)[.,)]?(?:\s|$)/g)
  ]
  return matches.at(-1)?.[1] ?? null
}

export function pastedCodeLine(code: string): string {
  const trimmed = code.trim()
  if (trimmed.length > 4096 || !/^[^\s#]+#[^\s#]+$/.test(trimmed))
    throw new Error(t('errors.signInCodeIncomplete'))
  return `${trimmed}\n`
}

export function failureDetail(
  tails: Record<SignInStream, string>,
  secrets: readonly string[]
): string | null {
  const last = (text: string): string | undefined =>
    splitLines(stripVTControlCharacters(text))
      .map((line) => line.trim())
      .filter(Boolean)
      .at(-1)
  let line = last(tails.stderr) ?? last(tails.stdout)
  if (!line) return null
  line = line.replace(/https?:\/\/[^\s]+/gi, (candidate) => {
    const url = URL.parse(candidate)
    return url ? url.origin + url.pathname : '…'
  })
  for (const secret of [...secrets].filter(Boolean).sort((a, b) => b.length - a.length))
    line = line.split(secret).join('…')
  return line.replace(/[A-Za-z0-9_-]{32,}/g, '…').slice(0, 300)
}

export function signInVerdict(end: SignInEnd): SignInVerdict {
  if (end.aborted) return { status: 'cancelled' }
  if (end.timedOut) return { status: 'failed', message: t('errors.accountLoginTimeout') }
  if (end.pageError) return { status: 'failed', message: end.pageError.message }
  if (!end.exit || end.exit.code !== 0 || end.exit.signal)
    return { status: 'failed', message: t('errors.accountLoginEnded') }
  return { status: 'probe' }
}
