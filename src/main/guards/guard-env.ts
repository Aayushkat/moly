import { tEnglish } from '../../renderer/src/strings/english'

export type GuardEnv = Readonly<Record<string, string | undefined>>

export type RefusalCode = 1 | 127

export type Refusal = { code: RefusalCode; message: string }

/** A variable's value, with unset read as empty, as `sh` reads `${X:-}`. */
export function envValue(env: GuardEnv, name: string): string {
  return env[name] ?? ''
}

export function inSession(env: GuardEnv): boolean {
  return envValue(env, 'MOLY_SESSION_ID') !== ''
}

export function variableMissing(name: string): Refusal {
  return { code: 1, message: tEnglish('isolation.variableMissing', { name }) }
}
