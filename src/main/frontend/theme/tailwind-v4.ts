import type { ThemeToken, TokenCategory } from '../../../shared/theme'

export type ThemeDecl = { name: string; value: string } | { reset: string }
export const SPACING_STEPS = [0, 0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24] as const
export const BORDER_WIDTHS = [0, 1, 2, 4, 8] as const
export type ThemeEvent = { import: string } | { declaration: ThemeDecl }

// Keep imports and declarations interleaved so imported resets affect earlier values.
export function themeEvents(css: string): ThemeEvent[] {
  const events: ThemeEvent[] = []
  const stack: string[] = []
  let text = ''
  let quote = ''
  let parentheses = 0
  const statement = (): void => {
    const value = text.trim()
    const imported =
      /^@import\s+(?:url\(\s*(?:"([^"]+)"|'([^']+)'|([^\s)]+))\s*\)|"([^"]+)"|'([^']+)')/i.exec(
        value
      )
    if (imported)
      events.push({ import: imported.slice(1).find((part) => part !== undefined) ?? '' })
    else if (stack.at(-1) === 'theme') {
      const decl = /^(--[\w*-]+)\s*:\s*([\s\S]+)$/.exec(value)
      if (decl)
        events.push({
          declaration:
            decl[2].trim() === 'initial'
              ? { reset: decl[1] }
              : { name: decl[1], value: decl[2].trim() }
        })
    }
    text = ''
  }
  for (let i = 0; i < css.length; i++) {
    const char = css[i]
    if (quote) {
      text += char
      if (char === '\\') text += css[++i] ?? ''
      else if (char === quote) quote = ''
    } else if (char === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2)
      i = end < 0 ? css.length : end + 1
      text += ' '
    } else if (char === '"' || char === "'") {
      quote = char
      text += char
    } else if (char === '(') {
      parentheses++
      text += char
    } else if (char === ')') {
      parentheses--
      text += char
    } else if (!parentheses && char === '{') {
      stack.push(/^@theme(?:\s|$)/.test(text.trim()) ? 'theme' : 'other')
      text = ''
    } else if (!parentheses && char === '}') {
      statement()
      stack.pop()
    } else if (!parentheses && char === ';') statement()
    else text += char
  }
  statement()
  return events
}
const namespaces: [string, TokenCategory][] = [
  ['color', 'color'],
  ['spacing', 'spacing'],
  ['text', 'fontSize'],
  ['font-weight', 'fontWeight'],
  ['radius', 'radius'],
  ['shadow', 'shadow']
]
// Text shadows hold no font sizes, and clearing fonts keeps font weights.
const nestedNamespaces: Record<string, string[]> = {
  font: ['font-weight'],
  text: ['text-shadow']
}
function inNamespace(key: string, namespace: string): boolean {
  return (
    key.startsWith(`--${namespace}-`) &&
    !(nestedNamespaces[namespace] ?? []).some(
      (nested) => key === `--${nested}` || key.startsWith(`--${nested}-`)
    )
  )
}
export function tokensFromV4(decls: ThemeDecl[]): ThemeToken[] {
  const values = new Map<string, string>()
  for (const decl of decls) {
    if ('reset' in decl) {
      for (const key of values.keys()) {
        if (
          decl.reset === '--*' ||
          (decl.reset.endsWith('-*')
            ? inNamespace(key, decl.reset.slice(2, -2))
            : key === decl.reset)
        )
          values.delete(key)
      }
    } else values.set(decl.name, decl.value)
  }
  const tokens = new Map<string, ThemeToken>()
  const add = (category: TokenCategory, name: string, value: string): void => {
    tokens.set(`${category}:${name}`, { category, name, value })
  }
  const base = /^([+-]?(?:\d*\.)?\d+)([a-z%]+)$/i.exec(values.get('--spacing') ?? '')
  if (base)
    for (const step of SPACING_STEPS)
      add('spacing', String(step), `${Number((Number(base[1]) * step).toFixed(10))}${base[2]}`)
  for (const [key, value] of values) {
    for (const [prefix, category] of namespaces) {
      if (!inNamespace(key, prefix)) continue
      const name = key.slice(prefix.length + 3)
      if (name && !name.includes('--')) add(category, name, value)
    }
  }
  for (const width of BORDER_WIDTHS)
    add('borderWidth', width === 1 ? 'border' : String(width), `${width}px`)
  return [...tokens.values()]
}
