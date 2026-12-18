import { describe, expect, it } from 'vitest'
import { cssPatchFor, rewriteClasses } from '../../src/main/frontend/class-edit'
import type { ProjectTheme, ThemeToken } from '../../src/shared/theme'

const spacing: ThemeToken = { category: 'spacing', name: '6', value: '1.5rem' }
const small: ThemeToken = { category: 'fontSize', name: 'sm', value: '.875rem' }
const base: ThemeToken = { category: 'fontSize', name: 'base', value: '1rem' }
const slate600: ThemeToken = { category: 'color', name: 'slate-600', value: '#456' }
const brand: ThemeToken = { category: 'color', name: 'brand-500', value: '#123' }
const slate200: ThemeToken = { category: 'color', name: 'slate-200', value: '#ddd' }
const width2: ThemeToken = { category: 'borderWidth', name: '2', value: '2px' }
const width1: ThemeToken = { category: 'borderWidth', name: 'border', value: '1px' }
const borderColor: ThemeToken = { category: 'color', name: 'border', value: '#abc' }
const tokens = [spacing, small, base, slate600, brand, slate200, width2, width1, borderColor]
const theme: ProjectTheme = { tailwind: 4, tokens, unavailable: [], unresolved: [] }

describe('class-edit', () => {
  it.each([
    ['ml-auto px-4 text-sm hover:px-8', 'ml-auto px-6 text-sm hover:px-8'],
    ['p-4', 'p-4 px-6'],
    ['  px-4\ttext-sm  ', '  px-6\ttext-sm  '],
    ['', 'px-6']
  ])('rewrites only the selected family in %s', (input, classes) => {
    expect(rewriteClasses(input, { property: 'paddingX', token: spacing }, theme)).toEqual({
      classes
    })
  })
  it.each([
    ['px-2 px-4', 'ambiguous'],
    ['!px-4', 'ambiguous'],
    ['px-4!', 'ambiguous'],
    ['pl-2 px-4', 'conflict'],
    ['ps-2 px-4', 'conflict']
  ])('refuses %s', (input, refuse) => {
    expect(rewriteClasses(input, { property: 'paddingX', token: spacing }, theme)).toEqual({
      refuse
    })
  })
  it.each([
    ['fontSize', base, 'text-sm text-slate-600', 'text-base text-slate-600'],
    ['color', brand, 'text-sm text-slate-600', 'text-sm text-brand-500'],
    ['borderWidth', width2, 'border border-slate-200', 'border-2 border-slate-200'],
    ['borderWidth', width1, 'border-2 border-slate-200', 'border border-slate-200'],
    ['borderColor', borderColor, 'border border-slate-200', 'border border-border']
  ] as const)('distinguishes %s from the other category', (property, token, input, classes) => {
    expect(rewriteClasses(input, { property, token }, theme)).toEqual({ classes })
  })
  it('refuses uncertain text categories instead of overwriting another utility', () => {
    expect(
      rewriteClasses(
        'text-center',
        { property: 'fontSize', token: { category: 'fontSize', name: 'base', value: '1rem' } },
        theme
      )
    ).toEqual({ refuse: 'ambiguous' })
  })
  it('does not mistake an arbitrary value colon for a variant', () => {
    expect(
      rewriteClasses('px-[length:var(--space)]', { property: 'paddingX', token: spacing }, theme)
    ).toEqual({ classes: 'px-6' })
  })
  it('preserves background and font utilities whose category is uncertain', () => {
    expect(
      rewriteClasses(
        'bg-cover',
        {
          property: 'backgroundColor',
          token: { category: 'color', name: 'brand-500', value: '#123' }
        },
        theme
      )
    ).toEqual({ refuse: 'ambiguous' })
    expect(
      rewriteClasses(
        'font-sans',
        { property: 'fontWeight', token: { category: 'fontWeight', name: 'bold', value: '700' } },
        theme
      )
    ).toEqual({ refuse: 'ambiguous' })
  })
  it('refuses a radius side conflict', () => {
    expect(
      rewriteClasses(
        'rounded-t-md',
        { property: 'radius', token: { category: 'radius', name: 'lg', value: '1rem' } },
        theme
      )
    ).toEqual({ refuse: 'conflict' })
  })
  it('expands axis patches and ignores text', () => {
    expect(cssPatchFor({ property: 'paddingX', token: spacing })).toEqual({
      'padding-left': '1.5rem',
      'padding-right': '1.5rem'
    })
    expect(cssPatchFor({ property: 'text', text: 'hello' })).toEqual({})
  })
})
