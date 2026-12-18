import type { Platform } from '../shared/platform'

export function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`
}

/** A path as Git Bash's sh and git read it: C:\Users\a b\k → C:/Users/a b/k. macOS: unchanged. */
export function shPath(value: string, platform: Platform): string {
  return platform === 'windows' ? value.replaceAll('\\', '/') : value
}
