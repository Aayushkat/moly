export const TOKEN_CATEGORIES = [
  'color',
  'spacing',
  'fontSize',
  'fontWeight',
  'radius',
  'shadow',
  'borderWidth'
] as const
export type TokenCategory = (typeof TOKEN_CATEGORIES)[number]
export interface ThemeToken {
  category: TokenCategory
  name: string
  value: string
}
export interface ProjectTheme {
  tailwind: 3 | 4 | null
  tokens: ThemeToken[]
  unavailable: TokenCategory[]
  unresolved: string[]
}
