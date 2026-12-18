// Page functions, like describe.ts: self-contained declarations run in the preview's main world.
import type { Box, Shape } from '../../../../shared/frontend-mode'

// The smallest box around the shape, in the coordinates the shape is in.
export function shapeBox(shape: Shape): Box {
  if (shape.type === 'outline') return shape.rect
  const left = Math.min(shape.from.x, shape.to.x)
  const top = Math.min(shape.from.y, shape.to.y)
  return {
    x: left,
    y: top,
    width: Math.max(shape.from.x, shape.to.x) - left,
    height: Math.max(shape.from.y, shape.to.y) - top
  }
}

// An SVG element for the shape, moved by the page's scroll so it stays on what it was drawn on.
export function shapeElement(
  shape: Shape,
  scrollX: number,
  scrollY: number,
  color: string
): SVGElement {
  const svg = 'http://www.w3.org/2000/svg'
  const attributes = (element: SVGElement, values: Record<string, string | number>): void => {
    for (const [name, value] of Object.entries(values)) element.setAttribute(name, String(value))
  }
  const stroke = { stroke: color, 'stroke-width': 3, fill: 'none', 'stroke-linecap': 'round' }
  if (shape.type === 'outline') {
    const rect = document.createElementNS(svg, 'rect')
    attributes(rect, {
      ...stroke,
      x: shape.rect.x - scrollX,
      y: shape.rect.y - scrollY,
      width: shape.rect.width,
      height: shape.rect.height,
      rx: 4
    })
    return rect
  }
  const fromX = shape.from.x - scrollX
  const fromY = shape.from.y - scrollY
  const toX = shape.to.x - scrollX
  const toY = shape.to.y - scrollY
  const angle = Math.atan2(toY - fromY, toX - fromX)
  const head = 14
  const spread = Math.PI / 7
  const wing = (side: number): string =>
    `L${toX - head * Math.cos(angle + side)} ${toY - head * Math.sin(angle + side)}`
  const path = document.createElementNS(svg, 'path')
  attributes(path, {
    ...stroke,
    'stroke-linejoin': 'round',
    d: `M${fromX} ${fromY} L${toX} ${toY} ${wing(spread)} M${toX} ${toY} ${wing(-spread)}`
  })
  return path
}

export const DRAW_FUNCTIONS = [shapeBox, shapeElement] as const
