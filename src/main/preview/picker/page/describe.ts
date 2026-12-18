// Page functions: they run in the preview's main world, assembled through Function.prototype.toString,
// so each one is a self-contained declaration that calls only the others in this folder.
// Main validates everything they return.

import type { FrameworkHints, PageElement } from '../page-events'

type ReactHints = NonNullable<FrameworkHints['react']>
type SvelteHintDraft = { file: unknown; line: unknown; column: unknown }
export type PageElementDraft = Omit<PageElement, 'hints'> & {
  hints: { react: ReactHints | null; svelte: SvelteHintDraft | null; vue: FrameworkHints['vue'] }
}

export interface DescribeLimits {
  text: number
  classes: number
  debugStack: number
  components: number
  selector: number
  fiberWalk: number
}

export interface PageFiber {
  tag: number
  type: unknown
  return: PageFiber | null
  child: PageFiber | null
  sibling: PageFiber | null
  stateNode?: unknown
  _debugStack?: { stack?: unknown } | null
  _debugOwner?: PageFiber | null
}

export function callSiteFrame(stack: string): string | null {
  for (const line of stack.split('\n')) {
    if (!line.startsWith('    at ')) continue
    if (line.includes('/node_modules/') || line.includes('/.vite/deps/')) continue
    const name = line.slice(7).split(' (')[0]
    if (/(^|\.)jsxs?(DEV)?$/.test(name) || name.startsWith('react-stack-')) continue
    return line
  }
  return null
}

export function componentName(type: unknown): string | null {
  if (typeof type === 'function') {
    const named = type as { displayName?: unknown; name?: unknown }
    const name = typeof named.displayName === 'string' ? named.displayName : named.name
    return typeof name === 'string' && name !== '' ? name : null
  }
  if (type && typeof type === 'object') {
    const wrapper = type as { displayName?: unknown; render?: unknown; type?: unknown }
    if (typeof wrapper.displayName === 'string' && wrapper.displayName !== '')
      return wrapper.displayName
    return componentName(wrapper.render ?? wrapper.type)
  }
  return null
}

export function fiberStack(fiber: PageFiber): string | null {
  const stack = fiber._debugStack?.stack
  return typeof stack === 'string' ? stack : null
}

function countFibers(
  start: PageFiber | null,
  match: (fiber: PageFiber) => boolean,
  limit: number
): { count: number; complete: boolean } {
  let count = 0
  let visited = 0
  const pending: PageFiber[] = start ? [start] : []
  while (pending.length > 0 && visited < limit) {
    const node = pending.pop()
    if (!node) break
    visited++
    if (match(node)) count++
    if (node.sibling) pending.push(node.sibling)
    if (node.child) pending.push(node.child)
  }
  return { count, complete: pending.length === 0 }
}

export function fiberOf(element: Element): PageFiber | null {
  const key = Object.keys(element).find((name) => name.startsWith('__reactFiber$'))
  return key ? ((element as unknown as Record<string, PageFiber | undefined>)[key] ?? null) : null
}

function reactHints(
  element: Element,
  limits: DescribeLimits
): { hints: ReactHints | null; components: string[] } {
  const fiber = fiberOf(element)
  if (!fiber) return { hints: null, components: [] }
  const components: string[] = []
  for (let node = fiber.return, steps = 0; node && steps < limits.fiberWalk; node = node.return) {
    steps++
    if (components.length >= limits.components) break
    const name = componentName(node.type)
    if (name) components.push(name)
  }
  const stack = fiberStack(fiber)
  const owner = fiber._debugOwner ?? null
  let ownerInstances: number | null = null
  let producerCount = 1
  if (owner) {
    let root: PageFiber | null = owner
    for (let steps = 0; root && root.tag !== 3 && steps < limits.fiberWalk; steps++)
      root = root.return
    if (root && root.tag === 3) {
      const owners = countFibers(root, (node) => node.type === owner.type, limits.fiberWalk)
      ownerInstances = owners.complete ? owners.count : null
    }
    const site = stack ? callSiteFrame(stack) : null
    if (site) {
      const produced = (node: PageFiber): boolean => {
        const nodeStack = node.tag === 5 ? fiberStack(node) : null
        return nodeStack !== null && callSiteFrame(nodeStack) === site
      }
      producerCount = Math.max(countFibers(owner.child, produced, limits.fiberWalk).count, 1)
    }
  }
  return {
    hints: {
      debugStack: stack ? stack.slice(0, limits.debugStack) : null,
      owner: owner ? componentName(owner.type) : null,
      ownerInstances,
      producerCount
    },
    components
  }
}

function svelteHint(element: Element): SvelteHintDraft | null {
  const meta = (element as unknown as { __svelte_meta?: { loc?: Record<string, unknown> } })
    .__svelte_meta
  const loc = meta?.loc
  if (!loc) return null
  return { file: loc.file, line: loc.line, column: loc.column }
}

function vueHint(element: Element): FrameworkHints['vue'] {
  const inspector = element.getAttribute('data-v-inspector')
  if (inspector) {
    const parts = inspector.split(':')
    if (parts.length >= 3)
      return { file: parts.slice(0, -2).join(':'), line: Number(parts[parts.length - 2]) }
  }
  const component = (
    element as unknown as { __vueParentComponent?: { type?: { __file?: unknown } } }
  ).__vueParentComponent
  const file = component?.type?.__file
  return typeof file === 'string' ? { file, line: null } : null
}

function selectorOf(element: Element, limit: number): string {
  const unique = (selector: string): boolean => {
    try {
      return document.querySelectorAll(selector).length === 1
    } catch {
      return false
    }
  }
  const parts: string[] = []
  for (
    let node: Element | null = element;
    node && node !== document.documentElement;
    node = node.parentElement
  ) {
    let part: string
    if (node.id) {
      part = `#${CSS.escape(node.id)}`
    } else {
      const testId = node.getAttribute('data-testid')
      const tag = node.localName
      part = tag
      if (testId) part += `[data-testid="${CSS.escape(testId)}"]`
      const siblings = node.parentElement
        ? Array.from(node.parentElement.children).filter((child) => child.localName === tag)
        : []
      if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(node) + 1})`
    }
    const selector = [part, ...parts].join(' > ')
    if (selector.length > limit) break
    parts.unshift(part)
    if (unique(selector)) return selector
  }
  return parts.length > 0 ? parts.join(' > ') : element.localName.slice(0, limit)
}

export function describeElement(
  element: Element,
  targetId: string,
  limits: DescribeLimits
): PageElementDraft {
  const guard = <T>(read: () => T, fallback: T): T => {
    try {
      return read()
    } catch {
      return fallback
    }
  }
  const react = guard(() => reactHints(element, limits), { hints: null, components: [] })
  const box = element.getBoundingClientRect()
  const style = getComputedStyle(element)
  return {
    targetId,
    tag: element.localName,
    id: element.id || null,
    classes: Array.from(element.classList).slice(0, limits.classes),
    text: (element.textContent ?? '')
      .slice(0, limits.text * 4)
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, limits.text),
    box: { x: box.x, y: box.y, width: box.width, height: box.height },
    styles: {
      color: style.color,
      backgroundColor: style.backgroundColor,
      fontSize: style.fontSize,
      fontFamily: style.fontFamily,
      display: style.display,
      position: style.position
    },
    selector: selectorOf(element, limits.selector),
    components: react.components,
    hints: {
      react: react.hints,
      svelte: guard(() => svelteHint(element), null),
      vue: guard(() => vueHint(element), null)
    }
  }
}

export const DESCRIBE_FUNCTIONS = [
  callSiteFrame,
  componentName,
  fiberStack,
  fiberOf,
  countFibers,
  reactHints,
  svelteHint,
  vueHint,
  selectorOf,
  describeElement
] as const
