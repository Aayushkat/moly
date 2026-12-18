import { globSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// e2e/host.ts holds every value that differs between macOS and Windows; any other e2e file that spells
// one fails on the system it does not fit.
const SYSTEM_LITERALS = [
  /\/usr\/bin/,
  /\/bin\//,
  /\/sbin/,
  /\.Trash/,
  /\bSHELL\b/,
  /cwd: '\/'/,
  /darwin/,
  /mac-arm64/,
  /Contents\//
]
// A PATH joined with ':'; a git object name like `${head}:${file}` names no PATH.
const COLON_PATH = /PATH.*\}:\$\{/

function systemLiteralLines(text: string): number[] {
  return text
    .split('\n')
    .flatMap((line, index) =>
      SYSTEM_LITERALS.some((literal) => literal.test(line)) || COLON_PATH.test(line)
        ? [index + 1]
        : []
    )
}

describe('e2e portability', () => {
  it('finds a planted system literal and passes portable lines', () => {
    expect(systemLiteralLines("const trash = join(home, '.Trash')")).toEqual([1])
    expect(systemLiteralLines('PATH: `${bin}:${node}`')).toEqual([1])
    expect(systemLiteralLines("{ cwd: '/' }\nSHELL: x")).toEqual([1, 2])
    expect(systemLiteralLines("MOLY_RESOLVING_SHELL_ENV: '1'\n`${head}:${file}`")).toEqual([])
  })

  it('keeps every system-specific value in e2e/host.ts', () => {
    const found: Record<string, number[]> = {}
    for (const file of globSync('e2e/*.ts')) {
      const name = file.replaceAll('\\', '/')
      if (name === 'e2e/host.ts') continue
      const lines = systemLiteralLines(readFileSync(file, 'utf8'))
      if (lines.length > 0) found[name] = lines
    }
    expect(found).toEqual({})
  })
})
