import type { ThemeToken, TokenCategory } from '../../../shared/theme'

export function classifyVariable(name: string, value: string): TokenCategory | null {
  const text = value.trim()
  if (!name.startsWith('--') || !text) return null
  if (/shadow/i.test(name) && /(?:\d(?:px|rem|em)|\bnone\b)/i.test(text)) return 'shadow'
  if (
    /^(?:#[\da-f]{3,8}|(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\(.+\)|transparent|currentColor|black|white|red|blue|green)$/i.test(
      text
    )
  )
    return 'color'
  if (/font[-_]?weight|weight/i.test(name) && /^(?:\d+|normal|bold|bolder|lighter)$/.test(text))
    return 'fontWeight'
  if (
    !/^(?:0|[+-]?(?:\d*\.)?\d+(?:px|r?em|%|vh|vw|ch|ex)|(?:calc|var|clamp|min|max)\(.+\))$/i.test(
      text
    )
  )
    return null
  if (/radius/i.test(name)) return 'radius'
  if (/font[-_]?size|text[-_]/i.test(name)) return 'fontSize'
  if (/border.*width|width.*border/i.test(name)) return 'borderWidth'
  if (/space|spacing|gap|padding|margin/i.test(name)) return 'spacing'
  return null
}
export function tokensFromVariables(vars: { name: string; value: string }[]): ThemeToken[] {
  return vars.flatMap(({ name, value }) => {
    const category = classifyVariable(name, value)
    return category ? [{ category, name, value }] : []
  })
}
