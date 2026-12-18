import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseChangelog } from '../../src/renderer/src/changelog'

describe('parseChangelog', () => {
  it('reads versions, dates and bullet lines in file order, ignoring the title and blank lines', () => {
    expect(
      parseChangelog(`# Changelog

## 0.2.0 · 2026-11-08

- Improved settings.
- Added changelog.

## 0.1.0 · 2026-01-02

- Initial release.
`)
    ).toEqual([
      {
        version: '0.2.0',
        date: '2026-11-08',
        lines: ['Improved settings.', 'Added changelog.']
      },
      { version: '0.1.0', date: '2026-01-02', lines: ['Initial release.'] }
    ])
  })

  it('ignores malformed headings and their bullets between valid entries', () => {
    expect(
      parseChangelog(`## 0.3.0 · 2027-01-01
- Latest release.
## 0.2.0 - 2026-12-01
- Invalid release.
## 0.1.0 · 2026-11-08
- Initial release.
`)
    ).toEqual([
      { version: '0.3.0', date: '2027-01-01', lines: ['Latest release.'] },
      { version: '0.1.0', date: '2026-11-08', lines: ['Initial release.'] }
    ])
  })

  it('parses the repository changelog into populated entries', () => {
    const markdown = readFileSync('CHANGELOG.md', 'utf8')
    const entries = parseChangelog(markdown)
    expect(entries).toHaveLength(
      markdown.split(/\r?\n/).filter((line) => line.startsWith('## ')).length
    )
    expect(entries.length).toBeGreaterThan(0)
    for (const entry of entries) {
      expect(entry.version).not.toBe('')
      expect(entry.date).not.toBe('')
      expect(entry.lines[0]).toBeTruthy()
    }
  })
})
