import { t } from '../renderer/src/strings/t'

// The first files by name, then how many more there are.
export function namedFiles(files: readonly string[], shown: number, say: typeof t = t): string {
  const named = files.slice(0, shown).join(', ')
  const more = files.length - shown
  return more > 0 ? say('common.moreFiles', { files: named, count: more }) : named
}
