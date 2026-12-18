import { expect, it } from 'vitest'
import { literalTheme } from '../../src/main/frontend/theme/tailwind-v3'

it('reads literal extensions without running the config', () => {
  expect(
    literalTheme(
      `throw new Error(); module.exports = { theme: { extend: { colors: { brand: { 500: '#123456' } } } } }`
    )
  ).toEqual({
    tokens: [{ category: 'color', name: 'brand-500', value: '#123456' }],
    unavailable: []
  })
})
it('unwraps typed exports and merges full and extended categories', () => {
  expect(
    literalTheme(
      `export default defineConfig({ theme: { fontSize: { sm: ['.875rem', { lineHeight: '1.5' }] }, colors: { ink: '#000' }, extend: { colors: { ink: '#111' } } } } as const) satisfies Config`
    ).tokens
  ).toEqual(
    expect.arrayContaining([
      { category: 'fontSize', name: 'sm', value: '.875rem' },
      { category: 'color', name: 'ink', value: '#111' }
    ])
  )
})
it('refuses a whole category with dynamic values', () => {
  const result = literalTheme(
    `module.exports = { theme: { colors: { ink: '#000' }, extend: { colors: { brand: () => '#123' }, spacing: { 4: '1rem' } } } }`
  )
  expect(result.unavailable).toEqual(['color'])
  expect(result.tokens).toEqual([{ category: 'spacing', name: '4', value: '1rem' }])
})
it('refuses opaque theme objects and invalid source', () => {
  expect(literalTheme('export default { theme: makeTheme() }').unavailable).toHaveLength(7)
  expect(literalTheme('export default {').unavailable).toHaveLength(7)
})
it('does not treat function calls within a category as literals', () => {
  expect(
    literalTheme(`export default { theme: { colors: transform({ ink: '#000' }) } }`).unavailable
  ).toEqual(['color'])
})
it('resolves a typed config binding', () => {
  expect(
    literalTheme(
      `const config: Config = { theme: { extend: { colors: { ink: '#000' } } } }; export default config`
    )
  ).toEqual({
    tokens: [{ category: 'color', name: 'ink', value: '#000' }],
    unavailable: []
  })
})
