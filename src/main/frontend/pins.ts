import { rekey } from '../../shared/rekey'
import { randomUUID } from 'node:crypto'
import {
  MAX_PIN_ELEMENTS,
  MAX_PINS,
  pinElements,
  type Box,
  type ElementTarget,
  type FreezeReport,
  type PickerMode,
  type PinTarget,
  type PinView,
  type PinsState,
  type Shared,
  type Size
} from '../../shared/frontend-mode'
import type { MolyEvent, PromptImage } from '../../shared/types'
import { t } from '../../renderer/src/strings/t'
import { AREA_CROP_MAX, PAGE_SNAPSHOT_MAX, PreviewResizedError } from '../preview/capture'
import type {
  FrameworkHints,
  PageElement,
  PageEvent,
  PagePoll
} from '../preview/picker/page-events'
import type { Picker } from '../preview/picker/picker'
import type { LocateResult, SourceLocation } from '../preview/source-locator'

export interface PinRecord {
  view: PinView
  raw: PageElement[]
  // Parallel to raw; null until found, or when there is none.
  locations: (SourceLocation | null)[]
  generation: string
  crop: PromptImage | null
  // Bumped by each drawing, added element and stored crop, so a sender can tell the pin was edited meanwhile.
  revision: number
}

// The room around a drawing's box that its crop keeps, in CSS pixels.
const DRAWING_PAD = 16
const CAPTURE_ATTEMPTS = 3

interface Board {
  sessionId: string
  open: boolean
  picker: PickerMode | null
  frozen: FreezeReport | null
  activePinId: string | null
  pins: PinRecord[]
  notice: string | null
  servedFrom: readonly string[]
  // Captures hide the overlay, so they run one at a time.
  captures: Promise<void>
}

// An uncounted owner may be shared, so it is never reported as unshared.
function sharedOf(react: FrameworkHints['react']): Shared {
  if (!react) return null
  const { owner, ownerInstances } = react
  if (ownerInstances === null) return 'unknown'
  if (ownerInstances <= 1) return null
  return owner ? { component: owner, places: ownerInstances } : 'unknown'
}

// What the page knows a pin by; a page pin has no elements of its own there.
function markerIds({ view, raw }: PinRecord): string[] {
  return view.target.kind === 'page' ? [] : raw.map(({ targetId }) => targetId)
}

function targetOf(element: PageElement): ElementTarget {
  const { tag, id, classes, text, box, styles, selector, components, hints } = element
  return {
    element: { tag, id, classes, text, box, styles, selector, components },
    located: {
      source: null,
      note: null,
      shared: sharedOf(hints.react),
      producerCount: hints.react?.producerCount ?? 1
    }
  }
}

export class PinBoard {
  private readonly boards = new Map<string, Board>()
  // A pin's latest capture, true once it stored the pin's picture.
  private readonly captureResults = new WeakMap<PinRecord, Promise<boolean>>()

  constructor(
    private readonly deps: {
      picker: Pick<Picker, 'attach' | 'detach' | 'send' | 'generation'>
      emit: (event: MolyEvent) => void
      focusPreview: (sessionId: string) => void
      locate: (
        sessionId: string,
        element: PageElement,
        servedFrom: readonly string[]
      ) => Promise<LocateResult>
      capture: (
        sessionId: string,
        box: Box | null,
        viewport: Size,
        max: Size
      ) => Promise<PromptImage>
    }
  ) {}

  async setOpen(sessionId: string, open: boolean): Promise<PinsState> {
    const board = this.board(sessionId)
    board.notice = null
    if (open) {
      await this.deps.picker.attach(sessionId)
      // A fresh overlay reports only the pins it cannot find.
      if (!board.open) for (const { view } of board.pins) view.onPage = true
      board.open = true
      this.sendMarkers(sessionId)
    } else {
      board.open = false
      board.picker = null
      board.frozen = null
      await this.deps.picker.detach(sessionId)
    }
    return this.publish(sessionId)
  }

  async setFrozen(sessionId: string, frozen: boolean): Promise<void> {
    const board = this.board(sessionId)
    board.notice = null
    const { report } = await this.deps.picker.send(sessionId, { type: 'freeze', on: frozen })
    board.frozen = frozen ? report : null
    this.publish(sessionId)
  }

  setActivePin(sessionId: string, pinId: string | null): void {
    const board = this.board(sessionId)
    board.activePinId = board.pins.some(({ view }) => view.id === pinId) ? pinId : null
    this.changed(sessionId)
  }

  async setMode(sessionId: string, mode: PickerMode | null): Promise<PinsState> {
    const board = this.board(sessionId)
    board.notice = null
    await this.deps.picker.send(sessionId, { type: 'mode', mode })
    board.picker = mode
    if (mode !== null) this.deps.focusPreview(sessionId)
    return this.publish(sessionId)
  }

  async pinPage(sessionId: string): Promise<void> {
    const board = this.board(sessionId)
    board.notice = null
    const generation = this.deps.picker.generation(sessionId)
    if (!generation) throw new Error(t('frontend.noPreview'))
    const { route, title, component, page, tree } = await this.deps.picker.send(sessionId, {
      type: 'describePage'
    })
    const record = this.begin(
      board,
      { kind: 'page', route, title, component, page: page && targetOf(page), tree },
      page ? [page] : [],
      generation
    )
    if (!record) {
      this.publish(sessionId)
      return
    }
    this.changed(sessionId)
    if (page) this.locate(board, page, generation, board.servedFrom)
    await this.snapshot(board, record, false)
  }

  forgetPins(sessionId: string, pinIds: readonly string[]): void {
    const board = this.board(sessionId)
    board.pins = board.pins.filter(({ view }) => !pinIds.includes(view.id))
    if (board.activePinId !== null && pinIds.includes(board.activePinId)) board.activePinId = null
    board.pins.forEach(({ view }, index) => (view.n = index + 1))
    this.changed(sessionId)
  }

  clear(sessionId: string): void {
    const board = this.board(sessionId)
    board.pins = []
    board.activePinId = null
    this.changed(sessionId)
  }

  state(sessionId: string): PinsState {
    const board = this.board(sessionId)
    return structuredClone({
      sessionId,
      open: board.open,
      picker: board.picker,
      frozen: board.frozen,
      pins: board.pins.map(({ view }) => view),
      activePinId: board.activePinId,
      notice: board.notice
    })
  }

  records(sessionId: string): PinRecord[] {
    return this.board(sessionId).pins
  }

  // Settles once every listed pin's latest capture has ended, including any queued while waiting;
  // a pin still pinned but left without its picture fails, so its annotation is never sent without
  // it. A pin removed meanwhile is left to the caller's own check.
  async captured(sessionId: string, pinIds: readonly string[]): Promise<void> {
    const records = this.board(sessionId).pins.filter(({ view }) => pinIds.includes(view.id))
    let waited: (Promise<boolean> | undefined)[]
    let pictured: boolean[]
    do {
      waited = records.map((record) => this.captureResults.get(record))
      pictured = await Promise.all(waited.map((result) => result ?? true))
    } while (records.some((record, i) => this.captureResults.get(record) !== waited[i]))
    records.forEach((record, i) => {
      if (!pictured[i] && this.records(sessionId).includes(record))
        throw new Error(t('frontend.captureMissing', { n: record.view.n }))
    })
  }

  moveSession(from: string, to: string): void {
    rekey(this.boards, from, to)
  }

  reconcile(sessionIds: ReadonlySet<string>): void {
    for (const sessionId of this.boards.keys())
      if (!sessionIds.has(sessionId)) this.boards.delete(sessionId)
  }

  onPoll(sessionId: string, poll: PagePoll, dropped: number): void {
    const board = this.boards.get(sessionId)
    if (!board?.open || poll.generation !== this.deps.picker.generation(sessionId)) return
    let pinsChanged = false
    board.servedFrom = poll.servedFrom
    if (dropped > 0) board.notice = t('frontend.unreadable')
    for (const event of poll.events) {
      if (event.kind === 'patched') continue
      if (event.kind === 'exit') board.picker = null
      else if (event.kind === 'freeze') board.frozen = event.report
      else if (event.kind === 'drawing') {
        const record = this.drawingPin(board, event, poll.generation)
        if (!record) continue
        record.view.drawings++
        record.revision++
        pinsChanged = true
        if (event.area) this.locate(board, event.area.container, poll.generation, poll.servedFrom)
        void this.snapshot(board, record, true)
      } else if (event.kind === 'markers') {
        const missing = new Set(event.missing)
        for (const { view, raw } of board.pins)
          view.onPage = raw.length === 0 || raw.some(({ targetId }) => !missing.has(targetId))
      } else if (event.kind === 'area') {
        const record = this.begin(
          board,
          { kind: 'area', container: targetOf(event.container), summary: event.summary },
          [event.container],
          poll.generation
        )
        if (!record) continue
        pinsChanged = true
        this.locate(board, event.container, poll.generation, poll.servedFrom)
        void this.snapshot(board, record, false)
      } else if (this.add(board, event.element, event.additive, poll.generation)) {
        pinsChanged = true
        this.locate(board, event.element, poll.generation, poll.servedFrom)
      }
    }
    if (pinsChanged) this.changed(sessionId)
    else if (dropped > 0 || poll.events.length > 0) this.publish(sessionId)
  }

  onReset(sessionId: string, generation: string): void {
    const board = this.boards.get(sessionId)
    if (!board?.open || generation !== this.deps.picker.generation(sessionId)) return
    board.picker = null
    board.frozen = null
    board.notice = null
    for (const { view } of board.pins) view.onPage = true
    this.changed(sessionId)
  }

  onStall(sessionId: string): void {
    const board = this.boards.get(sessionId)
    if (!board?.open) return
    board.notice = t('frontend.pageStalled')
    if (board.picker !== null) {
      board.picker = null
      // The notice already tells the user; a page this far gone may not take the command either.
      this.deps.picker.send(sessionId, { type: 'mode', mode: null }).catch(() => undefined)
    }
    this.publish(sessionId)
  }

  onClosed(sessionId: string): void {
    const board = this.boards.get(sessionId)
    if (!board?.open) return
    board.open = false
    board.picker = null
    board.frozen = null
    board.notice = null
    this.publish(sessionId)
  }

  private add(board: Board, element: PageElement, additive: boolean, generation: string): boolean {
    const last = board.pins.at(-1)
    const target = last?.view.target
    if (additive && last && target?.kind === 'element') {
      if (last.raw.some(({ targetId }) => targetId === element.targetId)) return false
      if (last.raw.length >= MAX_PIN_ELEMENTS) {
        board.notice = t('frontend.tooManyElements', { max: MAX_PIN_ELEMENTS })
        return false
      }
      last.raw.push(element)
      last.locations.push(null)
      last.revision++
      target.elements.push(targetOf(element))
      board.notice = null
      return true
    }
    return (
      this.begin(
        board,
        { kind: 'element', elements: [targetOf(element)] },
        [element],
        generation
      ) !== null
    )
  }

  private begin(
    board: Board,
    target: PinTarget,
    raw: PageElement[],
    generation: string,
    id: string = randomUUID()
  ): PinRecord | null {
    if (board.pins.length >= MAX_PINS) {
      board.notice = t('frontend.tooManyPins', { max: MAX_PINS })
      return null
    }
    const record: PinRecord = {
      view: {
        id,
        n: board.pins.length + 1,
        target,
        onPage: true,
        crop: false,
        drawings: 0
      },
      raw,
      locations: raw.map(() => null),
      generation,
      crop: null,
      revision: 0
    }
    board.pins.push(record)
    board.notice = null
    return record
  }

  private drawingPin(
    board: Board,
    { pinId, area }: Extract<PageEvent, { kind: 'drawing' }>,
    generation: string
  ): PinRecord | null {
    const known = board.pins.find(({ view }) => view.id === pinId)
    if (known || !area) return known ?? null
    return this.begin(
      board,
      { kind: 'area', container: targetOf(area.container), summary: area.summary },
      [area.container],
      generation,
      pinId
    )
  }

  private async captureOnce(
    board: Board,
    record: PinRecord,
    drawings: boolean
  ): Promise<PromptImage> {
    const targetIds = markerIds(record)
    const { box, viewport } = await this.deps.picker.send(board.sessionId, {
      type: 'captureBox',
      pinId: record.view.id,
      targetIds,
      drawings
    })
    if (targetIds.length > 0 && !box) throw new Error(t('frontend.cropFailed'))
    return this.deps.capture(
      board.sessionId,
      box && drawings
        ? {
            x: box.x - DRAWING_PAD,
            y: box.y - DRAWING_PAD,
            width: box.width + 2 * DRAWING_PAD,
            height: box.height + 2 * DRAWING_PAD
          }
        : box,
      viewport,
      record.view.target.kind === 'page' ? PAGE_SNAPSHOT_MAX : AREA_CROP_MAX
    )
  }

  // The crop of an element or area pin, or the one snapshot of a page pin; drawings add theirs.
  private snapshot(board: Board, record: PinRecord, drawings: boolean): Promise<void> {
    const run = async (): Promise<boolean> => {
      let image: PromptImage | null = null
      try {
        await this.deps.picker.send(board.sessionId, { type: 'captureMode', on: true })
        for (let attempt = 1; !image; attempt++) {
          try {
            image = await this.captureOnce(board, record, drawings)
          } catch (error) {
            if (!(error instanceof PreviewResizedError) || attempt === CAPTURE_ATTEMPTS) throw error
          }
        }
      } catch (error) {
        board.notice = error instanceof Error ? error.message : String(error)
      } finally {
        await this.deps.picker
          .send(board.sessionId, { type: 'captureMode', on: false })
          .catch((error: unknown) => {
            board.notice = error instanceof Error ? error.message : String(error)
          })
      }
      if (this.boards.get(board.sessionId) !== board || !board.pins.includes(record)) return false
      if (image && this.deps.picker.generation(board.sessionId) !== record.generation) {
        image = null
        board.notice = t('frontend.cropStale')
      }
      if (image) {
        record.crop = image
        record.revision++
        record.view.crop = true
      }
      this.publish(board.sessionId)
      return image !== null
    }
    const result = board.captures.then(run)
    this.captureResults.set(record, result)
    board.captures = result.then(() => undefined)
    return board.captures
  }

  private locate(
    board: Board,
    element: PageElement,
    generation: string,
    servedFrom: readonly string[]
  ): void {
    const record = board.pins.find(({ raw }) => raw.includes(element))
    if (!record) return
    const index = record.raw.indexOf(element)
    const { located } = pinElements(record.view.target)[index]
    const settle = (result: LocateResult): void => {
      if (this.deps.picker.generation(board.sessionId) !== generation) {
        located.note = t('frontend.sourceStale')
      } else if ('location' in result) {
        located.source = result.location
        record.locations[index] = result.location
      } else located.note = result.none
      if (this.boards.get(board.sessionId) === board && board.pins.includes(record))
        this.publish(board.sessionId)
    }
    this.deps
      .locate(board.sessionId, element, servedFrom)
      .then(settle, (error: unknown) =>
        settle({ none: error instanceof Error ? error.message : String(error) })
      )
  }

  private changed(sessionId: string): void {
    this.publish(sessionId)
    this.sendMarkers(sessionId)
  }

  private sendMarkers(sessionId: string): void {
    const board = this.board(sessionId)
    if (!board.open) return
    const pins = board.pins.map((record) => {
      const page = record.view.target.kind === 'page'
      return {
        id: record.view.id,
        n: record.view.n,
        targetIds: markerIds(record),
        selectors: page ? [] : record.raw.map(({ selector }) => selector)
      }
    })
    const active = board.pins.find(({ view }) => view.id === board.activePinId) ?? board.pins.at(-1)
    const generation = this.deps.picker.generation(sessionId)
    const failed = (error: unknown): void => {
      // A newer page was sent its own markers on reset.
      if (
        this.boards.get(board.sessionId) !== board ||
        this.deps.picker.generation(board.sessionId) !== generation
      )
        return
      board.notice = error instanceof Error ? error.message : String(error)
      this.publish(board.sessionId)
    }
    this.deps.picker
      .send(sessionId, { type: 'activePin', pinId: active?.view.id ?? null })
      .catch(failed)
    this.deps.picker.send(sessionId, { type: 'markers', pins }).catch(failed)
  }

  private publish(sessionId: string): PinsState {
    const pins = this.state(sessionId)
    this.deps.emit({ type: 'frontend-pins', pins })
    return pins
  }

  private board(sessionId: string): Board {
    let board = this.boards.get(sessionId)
    if (!board) {
      const boards = this.boards
      const created: Board = {
        get sessionId() {
          return [...boards].find(([, value]) => value === created)?.[0] ?? sessionId
        },
        open: false,
        picker: null,
        frozen: null,
        activePinId: null,
        pins: [],
        notice: null,
        servedFrom: [],
        captures: Promise.resolve()
      }
      board = created
      this.boards.set(sessionId, board)
    }
    return board
  }
}
