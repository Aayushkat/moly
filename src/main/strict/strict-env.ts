import { delimiter } from 'node:path'
import { relativeInside } from '../path-check'
import { NEVER_SHARED } from './strict-lists'

export const STRICT_ENV_PASSTHROUGH: readonly string[] = [
  'SHELL',
  'USER',
  'LOGNAME',
  'TMPDIR',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TERM',
  'COLORTERM',
  'TZ',
  '__CF_USER_TEXT_ENCODING'
]

export function strictAmbientEnv(
  cleaned: NodeJS.ProcessEnv,
  home: string,
  realHome: string
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = Object.fromEntries(
    Object.entries(cleaned).filter(([name]) => STRICT_ENV_PASSTHROUGH.includes(name))
  )
  env['HOME'] = home
  if (cleaned['PATH'] !== undefined) {
    env['PATH'] = cleaned['PATH']
      .split(delimiter)
      .filter((entry) => relativeInside(entry, realHome) === null)
      .join(delimiter)
  }
  return env
}

// A leading // makes a Claude permission path absolute.
export function strictDenyRules(realHome: string): string[] {
  return [
    'Bash(security *)',
    ...NEVER_SHARED.flatMap((rel) => {
      const path = `/${realHome}/${rel}`
      return [`Read(${path})`, `Read(${path}/**)`, `Edit(${path})`, `Edit(${path}/**)`]
    })
  ]
}
