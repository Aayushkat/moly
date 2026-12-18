import type { Platform } from '../../../shared/platform'
import { en, windowsCopy } from './en'

// English alone, so code that only ever speaks English (such as the guard policy every agent
// command starts) does not load the other languages.

type Leaves<T, Prefix extends string = ''> = {
  [K in keyof T & string]: T[K] extends string ? `${Prefix}${K}` : Leaves<T[K], `${Prefix}${K}.`>
}[keyof T & string]

export type StringKey = Leaves<typeof en>

export type Vars = Record<string, string | number>

export function find(dictionary: unknown, key: string): string | undefined {
  let node = dictionary
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null) return undefined
    node = (node as Record<string, unknown>)[part]
  }
  return typeof node === 'string' ? node : undefined
}

let copyPlatform: Platform = 'mac'

// Set once per process. Strings read while modules load come before it, so they have no twin.
export function setCopyPlatform(platform: Platform): void {
  copyPlatform = platform
}

/** The Windows wording of an English string, when Moly runs on Windows and the string has one. */
export function windowsTwin(key: StringKey): string | undefined {
  return copyPlatform === 'windows' ? find(windowsCopy, key) : undefined
}

export function english(key: StringKey): string {
  const text = windowsTwin(key) ?? find(en, key)
  if (text === undefined) throw new Error(`No English string "${key}"`)
  return text
}

export function fill(text: string, key: string, from: string, vars: Vars): string {
  return text.replace(/\{(\w+)\}/g, (_, name: string) => {
    if (!Object.hasOwn(vars, name)) {
      throw new Error(`Missing variable "${name}" for string "${key}" in ${from}`)
    }
    return String(vars[name])
  })
}

// For text that stays English whatever Moly shows, such as what agents read.
export function tEnglish(key: StringKey, vars: Vars = {}): string {
  return fill(english(key), key, 'en', vars)
}
