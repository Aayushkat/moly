import { t } from '../renderer/src/strings/t'

const NAMED_PATHS = 10

// The paths in `git status --porcelain -z`: "XY path" each, a rename or a copy followed by the
// path it came from.
export function porcelainPaths(status: string): string[] {
  const fields = status.split('\0')
  const paths: string[] = []
  for (let at = 0; at < fields.length; at++) {
    const entry = fields[at]
    if (!entry) continue
    paths.push(entry.slice(3))
    if (/[RC]/.test(entry.slice(0, 2))) at++
  }
  return paths
}

export function pathList(paths: readonly string[]): string {
  const named = paths.slice(0, NAMED_PATHS).join(', ')
  const more = paths.length - NAMED_PATHS
  return more > 0 ? t('errors.morePaths', { named, count: more }) : named
}
