import { parse, type ParserOptions } from '@babel/parser'
import { traverseFast, type JSXAttribute, type JSXElement, type Node } from '@babel/types'
import {
  PROPERTY_CATEGORIES,
  type EditPlan,
  type EditRefusal,
  type EditTarget,
  type StyleEdit
} from '../../shared/direct-edit'
import type { ProjectTheme } from '../../shared/theme'
import { plural, t, tEnglish } from '../../renderer/src/strings/t'
import {
  CSS_PROPERTIES,
  INLINE_OVERRIDES,
  classFor,
  familyClasses,
  rewriteClasses
} from './class-edit'

// A successful plan keeps the rewritten file in main; planSummary is what crosses IPC.
export type PlannedEdit =
  (Extract<EditPlan, { ok: true }> & { after: string }) | Extract<EditPlan, { ok: false }>

export function planSummary(plan: PlannedEdit): EditPlan {
  if (!plan.ok) return plan
  const { summary, producerCount } = plan
  return { ok: true, summary, producerCount }
}

const PARSE_OPTIONS: ParserOptions = { sourceType: 'module', plugins: ['jsx', 'typescript'] }

function attributes(element: JSXElement, name: string): JSXAttribute[] {
  return element.openingElement.attributes.filter(
    (attr): attr is JSXAttribute =>
      attr.type === 'JSXAttribute' && attr.name.type === 'JSXIdentifier' && attr.name.name === name
  )
}

function literalClass(element: JSXElement): string | null {
  if (
    element.openingElement.attributes.some((attribute) => attribute.type === 'JSXSpreadAttribute')
  )
    return null
  const attrs = attributes(element, 'className')
  if (attrs.length === 0) return ''
  return attrs.length === 1 && attrs[0].value?.type === 'StringLiteral'
    ? attrs[0].value.value
    : null
}

function sameClasses(value: string, classes: string[]): boolean {
  const left = new Set(value.split(/\s+/).filter(Boolean))
  const right = new Set(classes)
  return left.size === right.size && [...left].every((item) => right.has(item))
}

function collapse(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

// The only child an element's text edit can rewrite: plain JSX text or one string literal.
function textChild(element: JSXElement): { start: number; end: number; value: string } | null {
  const [child] = element.children
  if (element.children.length !== 1 || child.start == null || child.end == null) return null
  const { start, end } = child
  if (child.type === 'JSXText') return { start, end, value: child.value }
  return child.type === 'JSXExpressionContainer' && child.expression.type === 'StringLiteral'
    ? { start, end, value: child.expression.value }
    : null
}

function replace(source: string, node: Pick<Node, 'start' | 'end'>, value: string): string | null {
  if (node.start == null || node.end == null) return null
  return source.slice(0, node.start) + value + source.slice(node.end)
}

function insertAttribute(source: string, element: JSXElement, attribute: string): string | null {
  const end = element.openingElement.name.end
  return end == null ? null : source.slice(0, end) + ` ${attribute}` + source.slice(end)
}

function styleEdit(
  source: string,
  element: JSXElement,
  edit: Exclude<StyleEdit, { property: 'text' }>
): string | null {
  const entries = CSS_PROPERTIES[edit.property].map(
    (property) =>
      [
        property.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase()),
        `'var(${edit.token.name})'`
      ] as const
  )
  const attrs = attributes(element, 'style')
  if (!attrs.length)
    return insertAttribute(
      source,
      element,
      `style={{ ${entries.map(([key, value]) => `${key}: ${value}`).join(', ')} }}`
    )
  if (attrs.length !== 1) return null
  const attr = attrs[0]
  if (
    attr.value?.type !== 'JSXExpressionContainer' ||
    attr.value.expression.type !== 'ObjectExpression'
  )
    return null
  const object = attr.value.expression
  const properties = new Map<string, Node>()
  for (const property of object.properties) {
    if (property.type !== 'ObjectProperty' || property.computed || property.shorthand) return null
    const key =
      property.key.type === 'Identifier'
        ? property.key.name
        : property.key.type === 'StringLiteral'
          ? property.key.value
          : null
    if (key === null || properties.has(key)) return null
    properties.set(key, property.value)
  }
  const changes: { start: number; end: number; value: string }[] = []
  const missing: string[] = []
  for (const [key, value] of entries) {
    const node = properties.get(key)
    if (node) {
      if (node.start == null || node.end == null) return null
      changes.push({ start: node.start, end: node.end, value })
    } else missing.push(`${key}: ${value}`)
  }
  if (missing.length) {
    const last = object.properties.at(-1)
    const position = last ? last.end : object.start == null ? null : object.start + 1
    if (position == null) return null
    changes.push({
      start: position,
      end: position,
      value: last ? `, ${missing.join(', ')}` : ` ${missing.join(', ')} `
    })
  }
  return changes
    .sort((a, b) => b.start - a.start)
    .reduce(
      (after, change) => after.slice(0, change.start) + change.value + after.slice(change.end),
      source
    )
}

function inlineOverride(properties: string[], edit: StyleEdit): boolean {
  if (edit.property === 'text') return false
  return properties.some(
    (property) => property === 'all' || INLINE_OVERRIDES[edit.property].test(property)
  )
}

export function planDirectEdit(
  source: string,
  target: EditTarget,
  edit: StyleEdit,
  theme: ProjectTheme
): PlannedEdit {
  const shared = typeof target.shared === 'object' ? target.shared : null
  const refuse = (
    reason: EditRefusal,
    messageKey: EditRefusal | 'unparsable' | 'ambiguousClass' = reason
  ): PlannedEdit => {
    const vars = { component: shared?.component ?? target.tag, places: shared?.places ?? 0 }
    const message = t(`directEdit.${messageKey}`, vars)
    const agentMessage = tEnglish(`directEdit.${messageKey}`, vars)
    return {
      ok: false,
      reason,
      message,
      instruction: tEnglish('directEdit.instruction', {
        property: edit.property.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`),
        value:
          edit.property === 'text'
            ? JSON.stringify(edit.text)
            : theme.tailwind === null
              ? `var(${edit.token.name})`
              : classFor(edit),
        before:
          edit.property === 'text'
            ? JSON.stringify(target.text)
            : theme.tailwind === null
              ? inlineOverride(target.inlineStyle, edit)
                ? tEnglish('directEdit.setInline')
                : tEnglish('directEdit.none')
              : familyClasses(target.classes.join(' '), edit, theme).join(' ') ||
                tEnglish('directEdit.none'),
        tag: target.tag,
        classes: JSON.stringify(target.classes.join(' ')),
        file: target.file,
        line: target.line,
        reason: agentMessage.charAt(0).toLowerCase() + agentMessage.slice(1)
      })
    }
  }
  if (shared && shared.places > 1) return refuse('shared')
  if (target.shared === 'unknown') return refuse('sharedUnknown')
  if (
    edit.property !== 'text' &&
    ((theme.tailwind === null && !/^--[\w-]+$/.test(edit.token.name)) ||
      edit.token.category !== PROPERTY_CATEGORIES[edit.property] ||
      !theme.tokens.some(
        (token) =>
          token.category === edit.token.category &&
          token.name === edit.token.name &&
          token.value === edit.token.value
      ))
  )
    return refuse('notInTheme')
  if (theme.tailwind !== null && inlineOverride(target.inlineStyle, edit))
    return refuse('inlineOverride')
  let candidates: { element: JSXElement; classes: string | null }[]
  try {
    const ast = parse(source, PARSE_OPTIONS)
    const found: JSXElement[] = []
    traverseFast(ast, (node) => {
      if (node.type === 'JSXElement') found.push(node)
    })
    candidates = found
      .filter((element) => {
        const opening = element.openingElement
        return (
          opening.name.type === 'JSXIdentifier' &&
          opening.name.name === target.tag &&
          opening.loc != null &&
          Math.abs(opening.loc.start.line - target.line) <= 15
        )
      })
      .map((element) => ({ element, classes: literalClass(element) }))
  } catch {
    return refuse('notFound', 'unparsable')
  }
  // Dynamic entries may produce the DOM's classes.
  candidates = candidates.filter(
    ({ element, classes }) =>
      classes === null ||
      (sameClasses(classes, target.classes) &&
        (target.classes.length > 0 || attributes(element, 'className').length === 0))
  )
  if (candidates.length > 1)
    candidates = candidates.filter(({ element }) => {
      const value = textChild(element)?.value
      return value !== undefined && collapse(value) === collapse(target.text)
    })
  if (!candidates.length) return refuse('notFound')
  if (candidates.length > 1) return refuse('ambiguous')
  const { element, classes } = candidates[0]
  if (classes === null) return refuse('dynamic')
  let after: string | null
  if (edit.property === 'text') {
    const child = textChild(element)
    if (!child) return refuse('dynamic')
    // JSX drops whitespace runs that hold a line break; they are formatting and stay as they are.
    const raw = source.slice(child.start, child.end)
    const leading = raw.match(/^[ \t\r\n]*/)?.[0] ?? ''
    const trailing = raw.match(/[ \t\r\n]*$/)?.[0] ?? ''
    const start = child.start + (/[\r\n]/.test(leading) ? leading.length : 0)
    const end = Math.max(start, child.end - (/[\r\n]/.test(trailing) ? trailing.length : 0))
    after = replace(
      source,
      { start, end },
      /[{}<>&\r\n]|^\s|\s$/.test(edit.text) ? `{${JSON.stringify(edit.text)}}` : edit.text
    )
  } else if (theme.tailwind === null) {
    after = styleEdit(source, element, edit)
  } else {
    const rewritten = rewriteClasses(classes, edit, theme)
    if ('refuse' in rewritten)
      return refuse(
        rewritten.refuse,
        rewritten.refuse === 'ambiguous' ? 'ambiguousClass' : 'conflict'
      )
    const attr = attributes(element, 'className')[0]
    if (!attr)
      after = insertAttribute(source, element, `className=${JSON.stringify(rewritten.classes)}`)
    else {
      const value = attr.value
      if (
        value?.type !== 'StringLiteral' ||
        value.start == null ||
        value.end == null ||
        source.slice(value.start + 1, value.end - 1) !== classes
      )
        return refuse('dynamic')
      after = replace(source, { start: value.start + 1, end: value.end - 1 }, rewritten.classes)
    }
  }
  if (after === null) return refuse('dynamic')
  try {
    parse(after, PARSE_OPTIONS)
  } catch {
    return refuse('dynamic')
  }
  return {
    ok: true,
    after,
    producerCount: target.producerCount,
    summary: plural('directEdit.summary', target.producerCount)
  }
}
