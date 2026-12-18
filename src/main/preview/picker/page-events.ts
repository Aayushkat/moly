import {
  COUNTED_FREEZE_SKIPS,
  type FreezeSkip,
  MAX_PIN_ELEMENTS,
  MAX_PINS,
  type Box,
  type ElementInfo,
  type FreezeReport,
  type Shape,
  type Size
} from '../../../shared/frontend-mode'
import { isRecord } from '../../../shared/record'
import type { CommandReply, PickerCommand } from './picker'

export interface FrameworkHints {
  react: {
    debugStack: string | null
    owner: string | null
    // null: the fiber walk hit its cap before counting every instance.
    ownerInstances: number | null
    producerCount: number
  } | null
  svelte: { file: string; line: number; column: number } | null
  vue: { file: string; line: number | null } | null
}

export interface PageElement extends ElementInfo {
  targetId: string
  hints: FrameworkHints
}

export type PageEvent =
  | { kind: 'select'; additive: boolean; element: PageElement }
  | { kind: 'area'; container: PageElement; summary: string[] }
  // pinId: the pin the drawing was made for; the page names a new one with the area made from the
  // drawing's box when there was no pin.
  | {
      kind: 'drawing'
      pinId: string
      shape: Shape
      area: { container: PageElement; summary: string[] } | null
    }
  | { kind: 'freeze'; report: FreezeReport | null }
  | { kind: 'markers'; missing: string[] }
  | { kind: 'exit' }
  | { kind: 'patched'; editId: string; generation: string }

export interface PageDescription {
  route: string
  title: string
  component: string | null
  page: PageElement | null
  tree: string[]
}

export interface CaptureBoxReply {
  box: Box | null
  viewport: Size
}

export interface FreezeReply {
  report: FreezeReport | null
}

export interface RootVariablesReply {
  variables: { name: string; value: string }[]
}

// devIds: style[data-vite-dev-id] values; links: paths of same-origin stylesheet links.
export interface CssEntriesReply {
  devIds: string[]
  links: string[]
}

// null: the target is no longer on the page.
export interface InlineStyleReply {
  properties: string[] | null
}

export interface PagePoll {
  generation: string
  events: PageEvent[]
  // The style[data-vite-dev-id] values of the page.
  servedFrom: string[]
}

export const PAGE_LIMITS = {
  events: 50,
  text: 200,
  classes: 40,
  className: 100,
  selector: 300,
  debugStack: 8_192,
  components: 3,
  name: 80,
  style: 120,
  file: 1_024,
  servedFrom: 50,
  fiberWalk: 5_000,
  summary: 8,
  signature: 60,
  line: 200,
  areaNodes: 2_000,
  treeLines: 20,
  treeDepth: 3,
  skipped: 5,
  variables: 500,
  variableValue: 400,
  styleProperties: 100
} as const

const MAX_MARKER_TARGETS = MAX_PINS * MAX_PIN_ELEMENTS

class Unreadable extends Error {}

function fail(): never {
  throw new Unreadable()
}

function record(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : fail()
}

function bounded(value: unknown, max: number): string {
  return typeof value === 'string' && value.length <= max ? value : fail()
}

function clipped(value: unknown, max: number): string {
  return typeof value === 'string' ? value.slice(0, max) : fail()
}

function finite(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fail()
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : fail()
}

function line(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : fail()
}

function positive(value: unknown): number {
  const number = finite(value)
  return number > 0 ? number : fail()
}

function nullable<T>(value: unknown, read: (value: unknown) => T): T | null {
  return value === null ? null : read(value)
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : fail()
}

function readBox(value: unknown): Box {
  const box = record(value)
  return {
    x: finite(box.x),
    y: finite(box.y),
    width: finite(box.width),
    height: finite(box.height)
  }
}

function readShape(value: unknown): Shape {
  const shape = record(value)
  const point = (raw: unknown): { x: number; y: number } => {
    const at = record(raw)
    return { x: finite(at.x), y: finite(at.y) }
  }
  switch (shape.type) {
    case 'arrow':
      return { type: 'arrow', from: point(shape.from), to: point(shape.to) }
    case 'outline':
      return { type: 'outline', rect: readBox(shape.rect) }
    default:
      return fail()
  }
}

function readSkip(value: unknown): FreezeSkip {
  const skip = record(value)
  if (skip.kind === 'timer-driven-animation') return { kind: skip.kind }
  const kind = COUNTED_FREEZE_SKIPS.find((known) => known === skip.kind)
  return kind ? { kind, count: count(skip.count) } : fail()
}

function readReport(value: unknown): FreezeReport {
  const report = record(value)
  return {
    animations: count(report.animations),
    videos: count(report.videos),
    hoverRules: count(report.hoverRules),
    skipped: list(report.skipped).slice(0, PAGE_LIMITS.skipped).map(readSkip)
  }
}

function readArea(value: unknown): { container: PageElement; summary: string[] } {
  const area = record(value)
  return {
    container: readElement(area.container),
    summary: list(area.summary)
      .slice(0, PAGE_LIMITS.summary)
      .map((line) => clipped(line, PAGE_LIMITS.line))
  }
}

function readStyles(value: unknown): ElementInfo['styles'] {
  const styles = record(value)
  const style = (key: string): string => clipped(styles[key], PAGE_LIMITS.style)
  return {
    color: style('color'),
    backgroundColor: style('backgroundColor'),
    fontSize: style('fontSize'),
    fontFamily: style('fontFamily'),
    display: style('display'),
    position: style('position')
  }
}

function readHints(value: unknown): FrameworkHints {
  const hints = record(value)
  return {
    react: nullable(hints.react, (raw) => {
      const react = record(raw)
      return {
        debugStack: nullable(react.debugStack, (stack) => clipped(stack, PAGE_LIMITS.debugStack)),
        owner: nullable(react.owner, (owner) => clipped(owner, PAGE_LIMITS.name)),
        ownerInstances: nullable(react.ownerInstances, count),
        producerCount: count(react.producerCount)
      }
    }),
    svelte: nullable(hints.svelte, (raw) => {
      const svelte = record(raw)
      return {
        file: bounded(svelte.file, PAGE_LIMITS.file),
        line: line(svelte.line),
        column: count(svelte.column)
      }
    }),
    vue: nullable(hints.vue, (raw) => {
      const vue = record(raw)
      return { file: bounded(vue.file, PAGE_LIMITS.file), line: nullable(vue.line, line) }
    })
  }
}

function readElement(value: unknown): PageElement {
  const element = record(value)
  return {
    targetId: bounded(element.targetId, PAGE_LIMITS.name),
    tag: clipped(element.tag, PAGE_LIMITS.name),
    id: nullable(element.id, (id) => clipped(id, PAGE_LIMITS.name)),
    classes: list(element.classes)
      .slice(0, PAGE_LIMITS.classes)
      .filter(
        (name): name is string => typeof name === 'string' && name.length <= PAGE_LIMITS.className
      ),
    text: clipped(element.text, PAGE_LIMITS.text),
    box: readBox(element.box),
    styles: readStyles(element.styles),
    selector: bounded(element.selector, PAGE_LIMITS.selector),
    components: list(element.components)
      .slice(0, PAGE_LIMITS.components)
      .map((name) => clipped(name, PAGE_LIMITS.name)),
    hints: readHints(element.hints)
  }
}

function readEvent(value: unknown): PageEvent {
  const event = record(value)
  switch (event.kind) {
    case 'select':
      if (typeof event.additive !== 'boolean') return fail()
      return { kind: 'select', additive: event.additive, element: readElement(event.element) }
    case 'area':
      return { kind: 'area', ...readArea(event) }
    case 'drawing':
      return {
        kind: 'drawing',
        pinId: bounded(event.pinId, PAGE_LIMITS.name),
        shape: readShape(event.shape),
        area: nullable(event.area, readArea)
      }
    case 'freeze':
      return { kind: 'freeze', report: nullable(event.report, readReport) }
    case 'markers': {
      const missing = list(event.missing)
      if (missing.length > MAX_MARKER_TARGETS) return fail()
      return { kind: 'markers', missing: missing.map((id) => bounded(id, PAGE_LIMITS.name)) }
    }
    case 'exit':
      return { kind: 'exit' }
    case 'patched':
      return {
        kind: 'patched',
        editId: bounded(event.editId, PAGE_LIMITS.name),
        generation: bounded(event.generation, PAGE_LIMITS.name)
      }
    default:
      return fail()
  }
}

export function parsePagePoll(raw: unknown): { poll: PagePoll | null; dropped: number } {
  if (
    !isRecord(raw) ||
    typeof raw.generation !== 'string' ||
    raw.generation === '' ||
    raw.generation.length > PAGE_LIMITS.name ||
    !Array.isArray(raw.events) ||
    !Array.isArray(raw.servedFrom)
  )
    return { poll: null, dropped: 1 }
  let dropped = Math.max(0, raw.events.length - PAGE_LIMITS.events)
  const events: PageEvent[] = []
  for (const value of raw.events.slice(0, PAGE_LIMITS.events)) {
    try {
      events.push(readEvent(value))
    } catch (error) {
      if (!(error instanceof Unreadable)) throw error
      dropped++
    }
  }
  const servedFrom = raw.servedFrom
    .slice(0, PAGE_LIMITS.servedFrom)
    .filter((id): id is string => typeof id === 'string' && id.length <= PAGE_LIMITS.file)
  return { poll: { generation: raw.generation, events, servedFrom }, dropped }
}

function readDescription(value: unknown): PageDescription {
  const description = record(value)
  return {
    route: clipped(description.route, PAGE_LIMITS.line),
    title: clipped(description.title, PAGE_LIMITS.line),
    component: nullable(description.component, (name) => clipped(name, PAGE_LIMITS.name)),
    page: nullable(description.page, readElement),
    tree: list(description.tree)
      .slice(0, PAGE_LIMITS.treeLines)
      .map((line) => clipped(line, PAGE_LIMITS.line))
  }
}

function readCaptureBox(value: unknown): CaptureBoxReply {
  const reply = record(value)
  const viewport = record(reply.viewport)
  return {
    box: nullable(reply.box, readBox),
    viewport: { width: positive(viewport.width), height: positive(viewport.height) }
  }
}

function readFreezeReply(value: unknown): FreezeReply {
  return { report: nullable(record(value).report, readReport) }
}

function readVariables(value: unknown): RootVariablesReply {
  const variables = list(record(value).variables)
  if (variables.length > PAGE_LIMITS.variables) return fail()
  return {
    variables: variables.map((raw) => {
      const variable = record(raw)
      const name = bounded(variable.name, PAGE_LIMITS.name)
      return {
        name: name.startsWith('--') ? name : fail(),
        value: bounded(variable.value, PAGE_LIMITS.variableValue)
      }
    })
  }
}

function readEntries(value: unknown): CssEntriesReply {
  const entries = record(value)
  const paths = (raw: unknown): string[] => {
    const items = list(raw)
    if (items.length > PAGE_LIMITS.servedFrom) return fail()
    return items.map((item) => bounded(item, PAGE_LIMITS.file))
  }
  return {
    devIds: paths(entries.devIds),
    links: paths(entries.links).map((path) => (path.startsWith('/') ? path : fail()))
  }
}

function readInlineStyle(value: unknown): InlineStyleReply {
  return {
    properties: nullable(record(value).properties, (raw) => {
      const names = list(raw)
      if (names.length > PAGE_LIMITS.styleProperties) return fail()
      return names.map((name) => bounded(name, PAGE_LIMITS.name))
    })
  }
}

function readReply<T>(read: (value: unknown) => T, raw: unknown): T | null {
  try {
    return read(raw)
  } catch (error) {
    if (error instanceof Unreadable) return null
    throw error
  }
}

export function parseCommandReply<C extends PickerCommand>(
  command: C,
  raw: unknown
): CommandReply<C> | null {
  const reply = ((): unknown => {
    switch (command.type) {
      case 'mode':
      case 'markers':
      case 'captureMode':
      case 'activePin':
      case 'unpatch':
        return isRecord(raw) && raw.ok === true && Object.keys(raw).length === 1
          ? { ok: true }
          : null
      case 'describePage':
        return readReply(readDescription, raw)
      case 'captureBox':
        return readReply(readCaptureBox, raw)
      case 'freeze':
        return readReply(readFreezeReply, raw)
      case 'patch':
        return isRecord(raw) && Object.keys(raw).length === 1
          ? readReply((value) => ({ patched: count(record(value).patched) }), raw)
          : null
      case 'rootVariables':
        return readReply(readVariables, raw)
      case 'cssEntries':
        return readReply(readEntries, raw)
      case 'inlineStyle':
        return readReply(readInlineStyle, raw)
    }
  })()
  return reply as CommandReply<C> | null
}
