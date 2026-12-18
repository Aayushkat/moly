// Page functions, like describe.ts: self-contained declarations run in the preview's main world.

import type { Box } from '../../../../shared/frontend-mode'
import {
  componentName,
  describeElement,
  fiberOf,
  type DescribeLimits,
  type PageElementDraft,
  type PageFiber
} from './describe'

export interface AreaLimits {
  summary: number
  signature: number
  areaNodes: number
  treeLines: number
  treeDepth: number
  line: number
}

export type PageLimits = DescribeLimits & AreaLimits

interface PageDraft {
  route: string
  title: string
  component: string | null
  page: PageElementDraft | null
  tree: string[]
}

export function summarizeArea(signatures: string[], limit: number): string[] {
  const counts = new Map<string, number>()
  for (const signature of signatures) counts.set(signature, (counts.get(signature) ?? 0) + 1)
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([signature, count]) => (count > 1 ? `${signature} ×${count}` : signature))
}

export function areaContainer(box: Box): Element | null {
  const grid = 6
  let common: Element | null = null
  for (let row = 0; row < grid; row++) {
    for (let column = 0; column < grid; column++) {
      const x = box.x + ((column + 0.5) * box.width) / grid
      const y = box.y + ((row + 0.5) * box.height) / grid
      const hit = document.elementFromPoint(x, y)
      if (!hit) continue
      if (!common) common = hit
      for (; common && !common.contains(hit); common = common.parentElement);
    }
  }
  return common
}

export function describeArea(
  box: Box,
  host: Element,
  limits: PageLimits,
  targetIdFor: (element: Element) => string
): { container: PageElementDraft; summary: string[] } | null {
  const container = areaContainer(box)
  if (!container) return null
  const signatures: string[] = []
  const nodes = container.querySelectorAll('*')
  for (let index = 0; index < nodes.length && index < limits.areaNodes; index++) {
    const node = nodes[index]
    if (node === host) continue
    const rect = node.getBoundingClientRect()
    if (
      rect.width > 0 &&
      rect.height > 0 &&
      rect.right > box.x &&
      rect.left < box.x + box.width &&
      rect.bottom > box.y &&
      rect.top < box.y + box.height
    )
      signatures.push(
        (node.classList[0] ? `${node.localName}.${node.classList[0]}` : node.localName).slice(
          0,
          limits.signature
        )
      )
  }
  return {
    container: describeElement(container, targetIdFor(container), limits),
    summary: summarizeArea(signatures, limits.summary)
  }
}

// Lines "Parent: A, B ×2" for the named components under the root, nearest first, same names merged.
export function pageTree(root: PageFiber, rootName: string, limits: PageLimits): string[] {
  const edges = new Map<string, string[]>()
  const parents: { fiber: PageFiber; name: string; depth: number }[] = [
    { fiber: root, name: rootName, depth: 0 }
  ]
  let visited = 0
  walk: for (let parent = parents.pop(); parent; parent = parents.pop()) {
    const pending: PageFiber[] = parent.fiber.child ? [parent.fiber.child] : []
    for (let node = pending.pop(); node; node = pending.pop()) {
      if (++visited > limits.fiberWalk) break walk
      if (node.sibling) pending.push(node.sibling)
      const name = componentName(node.type)
      if (!name) {
        if (node.child) pending.push(node.child)
        continue
      }
      const children = edges.get(parent.name) ?? []
      children.push(name)
      edges.set(parent.name, children)
      if (parent.depth + 1 < limits.treeDepth)
        parents.unshift({ fiber: node, name, depth: parent.depth + 1 })
    }
  }
  return [...edges]
    .slice(0, limits.treeLines)
    .map(([name, children]) => `${name}: ${summarizeArea(children, Infinity).join(', ')}`)
}

export function describePage(
  limits: PageLimits,
  targetIdFor: (element: Element) => string
): PageDraft {
  const viewport = innerWidth * innerHeight
  const coverage = 0.5
  const covers = (element: Element): boolean => {
    const rect = element.getBoundingClientRect()
    const width = Math.min(rect.right, innerWidth) - Math.max(rect.left, 0)
    const height = Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 0)
    return width > 0 && height > 0 && width * height >= viewport * coverage
  }
  const centre = document.elementFromPoint(innerWidth / 2, innerHeight / 2)
  let page: Element | null = document.body
  for (let node = centre; node && node !== document.documentElement; node = node.parentElement) {
    if (covers(node)) {
      page = node
      break
    }
  }
  const described = page ? describeElement(page, targetIdFor(page), limits) : null
  const owner = page ? (fiberOf(page)?._debugOwner ?? null) : null
  const component = described?.hints.react?.owner ?? null
  return {
    route: (location.pathname + location.search).slice(0, limits.line),
    title: document.title.slice(0, limits.line),
    component,
    page: described,
    tree: owner && component ? pageTree(owner, component, limits) : []
  }
}

export const AREA_FUNCTIONS = [
  summarizeArea,
  areaContainer,
  describeArea,
  pageTree,
  describePage
] as const
