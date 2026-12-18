export interface ChangelogEntry {
  version: string
  date: string
  lines: string[]
}

export function parseChangelog(markdown: string): ChangelogEntry[] {
  const entries: ChangelogEntry[] = []
  let current: ChangelogEntry | undefined
  for (const line of markdown.split(/\r?\n/)) {
    const heading = /^## (\S+) · (\d{4}-\d{2}-\d{2})$/.exec(line)
    if (heading) {
      current = { version: heading[1], date: heading[2], lines: [] }
      entries.push(current)
    } else if (line.startsWith('## ')) {
      current = undefined
    } else if (line.startsWith('- ')) {
      current?.lines.push(line.slice(2))
    }
  }
  return entries
}
