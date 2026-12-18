import { PROPERTY_CATEGORIES, type EditProperty, type StyleEdit } from '../../shared/direct-edit'
import type { ProjectTheme, ThemeToken, TokenCategory } from '../../shared/theme'

type Property = Exclude<EditProperty, 'text'>
const BORDER_SIDES = [
  'border-x',
  'border-y',
  'border-t',
  'border-r',
  'border-b',
  'border-l',
  'border-s',
  'border-e'
]
const SHARED_PREFIXES: Readonly<Record<string, readonly TokenCategory[] | undefined>> = {
  text: ['fontSize', 'color'],
  border: ['borderWidth', 'color'],
  shadow: ['shadow', 'color'],
  bg: ['color'],
  font: ['fontWeight']
}

export const CLASS_FAMILIES: Readonly<Record<Property, { prefix: string; sides: string[] }>> = {
  padding: {
    prefix: 'p',
    sides: ['px', 'py', 'pt', 'pr', 'pb', 'pl', 'ps', 'pe']
  },
  paddingX: { prefix: 'px', sides: ['pl', 'pr', 'ps', 'pe'] },
  paddingY: { prefix: 'py', sides: ['pt', 'pb'] },
  margin: {
    prefix: 'm',
    sides: ['mx', 'my', 'mt', 'mr', 'mb', 'ml', 'ms', 'me']
  },
  marginX: { prefix: 'mx', sides: ['ml', 'mr', 'ms', 'me'] },
  marginY: { prefix: 'my', sides: ['mt', 'mb'] },
  gap: { prefix: 'gap', sides: ['gap-x', 'gap-y'] },
  fontSize: { prefix: 'text', sides: [] },
  color: { prefix: 'text', sides: [] },
  backgroundColor: { prefix: 'bg', sides: [] },
  fontWeight: { prefix: 'font', sides: [] },
  borderWidth: { prefix: 'border', sides: BORDER_SIDES },
  borderColor: { prefix: 'border', sides: BORDER_SIDES },
  radius: {
    prefix: 'rounded',
    sides: [
      'rounded-t',
      'rounded-r',
      'rounded-b',
      'rounded-l',
      'rounded-s',
      'rounded-e',
      'rounded-tl',
      'rounded-tr',
      'rounded-bl',
      'rounded-br',
      'rounded-ss',
      'rounded-se',
      'rounded-es',
      'rounded-ee'
    ]
  },
  shadow: { prefix: 'shadow', sides: [] }
}

export const CSS_PROPERTIES: Readonly<Record<Property, string[]>> = {
  padding: ['padding'],
  paddingX: ['padding-left', 'padding-right'],
  paddingY: ['padding-top', 'padding-bottom'],
  margin: ['margin'],
  marginX: ['margin-left', 'margin-right'],
  marginY: ['margin-top', 'margin-bottom'],
  gap: ['gap'],
  color: ['color'],
  backgroundColor: ['background-color'],
  fontSize: ['font-size'],
  fontWeight: ['font-weight'],
  borderWidth: ['border-width'],
  borderColor: ['border-color'],
  radius: ['border-radius'],
  shadow: ['box-shadow']
}

export const INLINE_OVERRIDES: Readonly<Record<Property, RegExp>> = {
  padding: /^padding/,
  paddingX: /^padding(-left|-right|-inline(-start|-end)?)?$/,
  paddingY: /^padding(-top|-bottom|-block(-start|-end)?)?$/,
  margin: /^margin/,
  marginX: /^margin(-left|-right|-inline(-start|-end)?)?$/,
  marginY: /^margin(-top|-bottom|-block(-start|-end)?)?$/,
  gap: /^(row-|column-)?gap$/,
  color: /^color$/,
  backgroundColor: /^background(-color)?$/,
  fontSize: /^font(-size)?$/,
  fontWeight: /^font(-weight)?$/,
  borderWidth: /^border(-(top|right|bottom|left|inline|block|start|end))*(-width)?$/,
  borderColor: /^border(-(top|right|bottom|left|inline|block|start|end))*(-color)?$/,
  radius: /^border(-[a-z]+)*-radius$/,
  shadow: /^box-shadow$/
}

function suffixOf(token: ThemeToken): string {
  return token.name === 'DEFAULT' || (token.category === 'borderWidth' && token.name === 'border')
    ? ''
    : token.name
}

export function classFor(edit: Exclude<StyleEdit, { property: 'text' }>): string {
  const prefix = CLASS_FAMILIES[edit.property].prefix
  const suffix = suffixOf(edit.token)
  return suffix === '' ? prefix : `${prefix}-${suffix}`
}

function hasPrefix(value: string, prefix: string): boolean {
  return value === prefix || value.startsWith(`${prefix}-`)
}

function hasVariant(value: string): boolean {
  let depth = 0
  for (const char of value) {
    if (char === '[' || char === '(') depth++
    else if (char === ']' || char === ')') depth--
    else if (char === ':' && depth === 0) return true
  }
  return false
}

function scanFamily(
  classList: string,
  property: Property,
  theme: ProjectTheme
): { matches: { index: number; value: string }[]; refuse: 'ambiguous' | 'conflict' | null } {
  let refuse: 'ambiguous' | 'conflict' | null = null
  const family = CLASS_FAMILIES[property]
  const matches: { index: number; value: string }[] = []
  for (const match of classList.matchAll(/\S+/g)) {
    const original = match[0]
    if (hasVariant(original)) continue
    const value = original.replace(/^!|!$/g, '').replace(/^-/, '')
    if (family.sides.some((side) => hasPrefix(value, side))) {
      refuse ??= 'conflict'
      continue
    }
    if (!hasPrefix(value, family.prefix)) continue
    const suffix = value === family.prefix ? '' : value.slice(family.prefix.length + 1)
    const relevant = SHARED_PREFIXES[family.prefix]
    if (relevant) {
      const categories = new Set(
        theme.tokens
          .filter((token) => suffixOf(token) === suffix && relevant.includes(token.category))
          .map((token) => token.category)
      )
      if (value === 'border') categories.add('borderWidth')
      if (categories.size === 0) {
        refuse ??= 'ambiguous'
        continue
      }
      if (!categories.has(PROPERTY_CATEGORIES[property])) continue
      if (categories.size > 1) refuse ??= 'ambiguous'
    }
    if (original.includes('!')) refuse ??= 'ambiguous'
    matches.push({ index: match.index, value: original })
  }
  if (matches.length > 1) refuse ??= 'ambiguous'
  return { matches, refuse }
}

export function familyClasses(
  classList: string,
  edit: Exclude<StyleEdit, { property: 'text' }>,
  theme: ProjectTheme
): string[] {
  return scanFamily(classList, edit.property, theme).matches.map((match) => match.value)
}

// The theme token the one class of the property's family sets, if there is exactly one.
export function tokenOfClass(
  classList: string,
  property: Property,
  theme: ProjectTheme
): ThemeToken | null {
  const [match, ...others] = scanFamily(classList, property, theme).matches
  if (!match || others.length) return null
  const category = PROPERTY_CATEGORIES[property]
  return (
    theme.tokens.find(
      (token) => token.category === category && classFor({ property, token }) === match.value
    ) ?? null
  )
}

export function rewriteClasses(
  classList: string,
  edit: Exclude<StyleEdit, { property: 'text' }>,
  theme: ProjectTheme
): { classes: string } | { refuse: 'ambiguous' | 'conflict' } {
  const { matches, refuse } = scanFamily(classList, edit.property, theme)
  if (refuse) return { refuse }
  const match = matches[0]
  const replacement = classFor(edit)
  return {
    classes: match
      ? classList.slice(0, match.index) +
        replacement +
        classList.slice(match.index + match.value.length)
      : classList + (classList && !/\s$/.test(classList) ? ' ' : '') + replacement
  }
}

export function cssPatchFor(edit: StyleEdit): Record<string, string> {
  if (edit.property === 'text') return {}
  return Object.fromEntries(
    CSS_PROPERTIES[edit.property].map((property) => [property, edit.token.value])
  )
}
