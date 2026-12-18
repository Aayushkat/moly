import { afterEach, expect, it, vi } from 'vitest'
import { lines } from '../../src/renderer/src/components/skills/line-diff'

afterEach(() => vi.unstubAllGlobals())

it.each(['trim', 'replace'])(
  'bounds matrix allocation for thousands of short lines: %s',
  (kind) => {
    let cells = 0
    vi.stubGlobal(
      'Uint32Array',
      new Proxy(Uint32Array, {
        construct(target, args) {
          cells += Number(args[0])
          if (cells > 1_000_000) throw new Error('Diff cell budget exceeded')
          return Reflect.construct(target, args)
        }
      })
    )
    const common = Array.from({ length: 3000 }, (_, i) => String(i))
    const before = kind === 'trim' ? [...common, 'old', ...common] : ['old', ...common, 'end']
    const after = kind === 'trim' ? [...common, 'new', ...common] : ['new', ...common, 'END']
    const result = lines({ before: before.join('\n'), after: after.join('\n') })
    expect(result).toContainEqual({ kind: 'removed', text: '- old' })
    expect(result).toContainEqual({ kind: 'added', text: '+ new' })
    if (kind === 'trim') expect(result).toHaveLength(4)
    else {
      expect(result.length).toBeLessThanOrEqual(2004)
      expect(result.some((line) => line.text.includes('lines omitted'))).toBe(true)
    }
  }
)

it('shows a single edit with one line of surrounding context', () => {
  expect(lines({ before: 'a\nb\nc\nd\ne', after: 'a\nb\nC\nd\ne' })).toEqual([
    { kind: 'context', text: '  b' },
    { kind: 'removed', text: '- c' },
    { kind: 'added', text: '+ C' },
    { kind: 'context', text: '  d' }
  ])
})
it('preserves unchanged middle lines and omits distant context between hunks', () => {
  expect(lines({ before: 'a\nb\nc\nd\ne\nf\ng', after: 'A\nb\nc\nd\ne\nf\nG' })).toEqual([
    { kind: 'removed', text: '- a' },
    { kind: 'added', text: '+ A' },
    { kind: 'context', text: '  b' },
    { kind: 'context', text: '  f' },
    { kind: 'removed', text: '- g' },
    { kind: 'added', text: '+ G' }
  ])
})
it('shows all lines of an added file', () => {
  expect(lines({ before: null, after: 'a\nb\n' })).toEqual([
    { kind: 'added', text: '+ a' },
    { kind: 'added', text: '+ b' }
  ])
})
it('shows all lines of a removed file', () => {
  expect(lines({ before: 'a\nb\n', after: null })).toEqual([
    { kind: 'removed', text: '- a' },
    { kind: 'removed', text: '- b' }
  ])
})
it('ignores the trailing newline without removing authored blank lines', () => {
  expect(lines({ before: 'a', after: 'a\n' })).toEqual([])
  expect(lines({ before: null, after: 'a\n\n' }).map((line) => line.text)).toEqual(['+ a', '+ '])
})
it('shows no lines when only the mode changed', () => {
  expect(lines({ before: 'a\nb\n', after: 'a\nb\n' })).toEqual([])
})

it('bounds replacement output for a large added file', () => {
  const result = lines({ before: null, after: 'line\n'.repeat(10000) })
  expect(result.length).toBeLessThanOrEqual(2004)
  expect(result.some((line) => line.text.includes('lines omitted'))).toBe(true)
})
