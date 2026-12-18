import type { Platform } from './platform'

// Windows lists keyboard-layout languages among the preferred ones, so the first can differ from the display language.
export function chooseSystemLocale(
  platform: Platform,
  displayLanguage: string,
  preferredLanguages: readonly string[]
): string {
  if (platform === 'windows') return displayLanguage
  return preferredLanguages[0] ?? displayLanguage
}
