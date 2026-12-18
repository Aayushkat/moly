import { parse } from '@babel/parser'
import type { Node } from '@babel/types'
import { TOKEN_CATEGORIES, type ThemeToken, type TokenCategory } from '../../../shared/theme'

const categories: [string, TokenCategory][] = [
  ['colors', 'color'],
  ['spacing', 'spacing'],
  ['fontSize', 'fontSize'],
  ['fontWeight', 'fontWeight'],
  ['borderRadius', 'radius'],
  ['boxShadow', 'shadow'],
  ['borderWidth', 'borderWidth']
]
function unwrap(node: Node): Node {
  if (node.type === 'TSAsExpression' || node.type === 'TSSatisfiesExpression')
    return unwrap(node.expression)
  return node
}
function configObject(node: Node, bindings: Map<string, Node>): Node {
  const value = unwrap(node)
  if (
    value.type === 'CallExpression' &&
    value.arguments.length === 1 &&
    value.arguments[0].type !== 'ArgumentPlaceholder' &&
    value.arguments[0].type !== 'SpreadElement'
  )
    return configObject(value.arguments[0], bindings)
  if (value.type === 'Identifier') {
    const initializer = bindings.get(value.name)
    if (initializer) {
      const remaining = new Map(bindings)
      remaining.delete(value.name)
      return configObject(initializer, remaining)
    }
  }
  return value
}
function properties(node: Node): Map<string, Node> | null {
  const object = unwrap(node)
  if (object.type !== 'ObjectExpression') return null
  const result = new Map<string, Node>()
  for (const prop of object.properties) {
    if (prop.type !== 'ObjectProperty' || prop.computed) return null
    const key =
      prop.key.type === 'Identifier'
        ? prop.key.name
        : prop.key.type === 'StringLiteral' || prop.key.type === 'NumericLiteral'
          ? String(prop.key.value)
          : null
    if (key === null) return null
    result.set(key, prop.value)
  }
  return result
}
function flatten(node: Node, category: TokenCategory, name: string, tokens: ThemeToken[]): boolean {
  const value = unwrap(node)
  if (value.type === 'StringLiteral' || value.type === 'NumericLiteral') {
    tokens.push({ category, name: name || 'DEFAULT', value: String(value.value) })
    return true
  }
  if (category === 'fontSize' && value.type === 'ArrayExpression') {
    const first = value.elements[0]
    return !!first && flatten(first, category, name, tokens)
  }
  const entries = properties(value)
  if (!entries) return false
  return [...entries].every(([key, child]) =>
    flatten(
      child,
      category,
      key === 'DEFAULT' ? name : [name, key].filter(Boolean).join('-'),
      tokens
    )
  )
}
export function literalTheme(configSource: string): {
  tokens: ThemeToken[]
  unavailable: TokenCategory[]
} {
  const failed = { tokens: [], unavailable: [...TOKEN_CATEGORIES] }
  let config: Node | undefined
  let ast: ReturnType<typeof parse>
  try {
    ast = parse(configSource, { sourceType: 'unambiguous', plugins: ['jsx', 'typescript'] })
  } catch {
    return failed
  }
  const bindings = new Map<string, Node>()
  for (const statement of ast.program.body) {
    if (statement.type === 'VariableDeclaration') {
      for (const declaration of statement.declarations)
        if (declaration.id.type === 'Identifier' && declaration.init)
          bindings.set(declaration.id.name, declaration.init)
    }
    if (statement.type === 'ExportDefaultDeclaration') config = statement.declaration
    if (
      statement.type === 'ExpressionStatement' &&
      statement.expression.type === 'AssignmentExpression'
    ) {
      const left = statement.expression.left
      if (
        left.type === 'MemberExpression' &&
        !left.computed &&
        left.object.type === 'Identifier' &&
        left.object.name === 'module' &&
        left.property.type === 'Identifier' &&
        left.property.name === 'exports'
      )
        config = statement.expression.right
    }
  }
  if (!config) return failed
  const root = properties(configObject(config, bindings))
  if (!root) return failed
  const themeNode = root.get('theme')
  if (!themeNode) return { tokens: [], unavailable: [] }
  const theme = properties(themeNode)
  if (!theme) return failed
  const extensionNode = theme.get('extend')
  const extension = extensionNode ? properties(extensionNode) : new Map<string, Node>()
  if (!extension) return failed
  const tokens: ThemeToken[] = []
  const unavailable: TokenCategory[] = []
  for (const [key, category] of categories) {
    const collected: ThemeToken[] = []
    const valid = [theme.get(key), extension.get(key)].every(
      (node) => !node || flatten(node, category, '', collected)
    )
    if (!valid) unavailable.push(category)
    else tokens.push(...new Map(collected.map((token) => [token.name, token])).values())
  }
  return { tokens, unavailable }
}
