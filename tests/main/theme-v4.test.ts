import { expect, it } from 'vitest'
import {
  themeEvents,
  tokensFromV4,
  type ThemeDecl
} from '../../src/main/frontend/theme/tailwind-v4'

it('reads nested themes with modifiers, skipping other rules and keyframes', () => {
  expect(
    themeEvents(`:root { --color-no: red; }
    @layer theme { @theme default inline reference { --color-*: initial;
    --color-ink: #000; @keyframes spin { to { --color-no: blue; } } } }`)
  ).toEqual([
    { declaration: { reset: '--color-*' } },
    { declaration: { name: '--color-ink', value: '#000' } }
  ])
  expect(themeEvents(`/* @import 'no'; */ @import 'a'; @import url("b") layer(theme);`)).toEqual([
    { import: 'a' },
    { import: 'b' }
  ])
})
it('expands spacing, filters metadata, applies resets and supplies border widths', () => {
  const declarations: ThemeDecl[] = [
    { name: '--color-red', value: 'red' },
    { name: '--spacing', value: '.25rem' },
    { name: '--text-shadow-md', value: '0 1px red' },
    { name: '--font-weight-bold', value: '700' },
    { reset: '--font-*' },
    { name: '--text-sm', value: '.875rem' },
    { name: '--text-sm--line-height', value: '1.5' },
    { reset: '--color-*' },
    { name: '--color-ink', value: '#000' }
  ]
  const tokens = tokensFromV4(declarations)
  expect(tokens.filter((t) => t.category === 'color')).toEqual([
    { category: 'color', name: 'ink', value: '#000' }
  ])
  expect(tokens).toEqual(
    expect.arrayContaining([
      { category: 'spacing', name: '4', value: '1rem' },
      { category: 'spacing', name: '0.5', value: '0.125rem' },
      { category: 'borderWidth', name: 'border', value: '1px' }
    ])
  )
  expect(tokens).toContainEqual({ category: 'fontWeight', name: 'bold', value: '700' })
  expect(tokens.filter((t) => t.category === 'fontSize')).toHaveLength(1)
})

it('preserves interleaved declarations and imports in source order', () => {
  expect(
    themeEvents(`
    @import "base";
    @theme { --color-ink: black; }
    @import "reset";
    @theme { --color-*: initial; --color-paper: white; }
  `)
  ).toEqual([
    { import: 'base' },
    { declaration: { name: '--color-ink', value: 'black' } },
    { import: 'reset' },
    { declaration: { reset: '--color-*' } },
    { declaration: { name: '--color-paper', value: 'white' } }
  ])
})
