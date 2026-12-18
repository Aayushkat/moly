import { describe, expect, it } from 'vitest'
import {
  PAGE_LIMITS,
  parseCommandReply,
  parsePagePoll,
  type PageElement
} from '../../src/main/preview/picker/page-events'

function element(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    targetId: 'g1:1',
    tag: 'h1',
    id: null,
    classes: ['text-2xl', 'font-bold'],
    text: 'Plans',
    box: { x: 10, y: 20, width: 300, height: 32 },
    styles: {
      color: 'rgb(0, 0, 0)',
      backgroundColor: 'rgba(0, 0, 0, 0)',
      fontSize: '24px',
      fontFamily: 'system-ui',
      display: 'block',
      position: 'static'
    },
    selector: '[data-testid="title"]',
    components: ['App'],
    hints: {
      react: {
        debugStack: 'Error\n    at App (http://h/src/App.tsx:9:5)',
        owner: 'App',
        ownerInstances: 1,
        producerCount: 1
      },
      svelte: null,
      vue: null
    },
    ...overrides
  }
}

function select(fields: Record<string, unknown> = {}): Record<string, unknown> {
  return { kind: 'select', additive: false, element: element(fields) }
}

function poll(events: unknown[]): unknown {
  return { generation: 'g1', events, servedFrom: ['/src/styles.css'] }
}

describe('page-events', () => {
  it('passes a valid poll through typed', () => {
    const { poll: parsed, dropped } = parsePagePoll(
      poll([select(), { kind: 'markers', missing: ['g1:2'] }, { kind: 'exit' }])
    )
    expect(dropped).toBe(0)
    expect(parsed).toEqual({
      generation: 'g1',
      servedFrom: ['/src/styles.css'],
      events: [
        { kind: 'select', additive: false, element: element() as unknown as PageElement },
        { kind: 'markers', missing: ['g1:2'] },
        { kind: 'exit' }
      ]
    })
  })

  it('caps text and classes', () => {
    const classes = Array.from({ length: 41 }, (_, index) => `c${index}`)
    const { poll: parsed } = parsePagePoll(poll([select({ text: 'x'.repeat(250), classes })]))
    const event = parsed?.events[0]
    if (event?.kind !== 'select') throw new Error('Expected a select')
    expect(event.element.text).toHaveLength(PAGE_LIMITS.text)
    expect(event.element.classes).toEqual(classes.slice(0, 40))
  })

  it('drops events with a bad box or an unknown kind', () => {
    const { poll: parsed, dropped } = parsePagePoll(
      poll([
        select({ box: { x: Number.NaN, y: 0, width: 1, height: 1 } }),
        { kind: 'eval' },
        select()
      ])
    )
    expect(dropped).toBe(2)
    expect(parsed?.events).toHaveLength(1)
  })

  it('never copies a __proto__ key', () => {
    const raw: unknown = JSON.parse(
      JSON.stringify(poll([select()])).replace(
        '"tag":"h1"',
        '"tag":"h1","__proto__":{"polluted":true}'
      )
    )
    const { poll: parsed } = parsePagePoll(raw)
    const event = parsed?.events[0]
    if (event?.kind !== 'select') throw new Error('Expected a select')
    expect(Object.getPrototypeOf(event.element)).toBe(Object.prototype)
    expect('polluted' in event.element).toBe(false)
    expect(Object.keys(event.element)).not.toContain('__proto__')
  })

  it('keeps at most 50 events', () => {
    const { poll: parsed, dropped } = parsePagePoll(
      poll(Array.from({ length: 60 }, () => ({ kind: 'exit' })))
    )
    expect(parsed?.events).toHaveLength(50)
    expect(dropped).toBe(10)
  })

  it('passes an unknown owner instance count', () => {
    const hints = {
      react: { debugStack: null, owner: 'Card', ownerInstances: null, producerCount: 1 },
      svelte: null,
      vue: null
    }
    const { poll: parsed, dropped } = parsePagePoll(poll([select({ hints })]))
    expect(dropped).toBe(0)
    const event = parsed?.events[0]
    expect(event?.kind === 'select' && event.element.hints.react?.ownerInstances).toBeNull()
  })

  it('reads an area event and bounds its summary', () => {
    const summary = Array.from({ length: 12 }, (_, index) => `li.item${index}`)
    const { poll: parsed, dropped } = parsePagePoll(
      poll([{ kind: 'area', container: element({ tag: 'ul' }), summary }])
    )
    expect(dropped).toBe(0)
    expect(parsed?.events).toEqual([
      { kind: 'area', container: element({ tag: 'ul' }), summary: summary.slice(0, 8) }
    ])
    expect(parsePagePoll(poll([{ kind: 'area', container: 'ul', summary: [] }])).dropped).toBe(1)
  })

  it('reads drawing and freeze events and drops malformed ones', () => {
    const shape = { type: 'arrow', from: { x: 1, y: 2 }, to: { x: 3, y: 4 } }
    const report = {
      animations: 1,
      videos: 0,
      hoverRules: 2,
      skipped: [{ kind: 'iframe', count: 2 }, { kind: 'timer-driven-animation' }]
    }
    const { poll: parsed, dropped } = parsePagePoll(
      poll([
        { kind: 'drawing', pinId: 'a', shape, area: null },
        { kind: 'freeze', report },
        { kind: 'freeze', report: null },
        { kind: 'drawing', pinId: 'a', shape: { type: 'blob' }, area: null },
        { kind: 'drawing', pinId: 7, shape, area: null },
        { kind: 'freeze', report: { ...report, animations: -1 } },
        { kind: 'freeze', report: { ...report, skipped: [{ kind: 'bogus', count: 1 }] } },
        { kind: 'freeze', report: { ...report, skipped: ['2 iframes'] } }
      ])
    )
    expect(dropped).toBe(5)
    expect(parsed?.events).toEqual([
      { kind: 'drawing', pinId: 'a', shape, area: null },
      { kind: 'freeze', report },
      { kind: 'freeze', report: null }
    ])
    expect(parseCommandReply({ type: 'freeze', on: true }, { report })).toEqual({ report })
    expect(parseCommandReply({ type: 'freeze', on: true }, { report: 'yes' })).toBeNull()
  })

  it('refuses a poll that is not one', () => {
    expect(parsePagePoll('nope')).toEqual({ poll: null, dropped: 1 })
    expect(parsePagePoll({ generation: 1, events: [], servedFrom: [] })).toEqual({
      poll: null,
      dropped: 1
    })
  })

  it('parseCommandReply returns null for a reply of the wrong shape', () => {
    const command = { type: 'mode', mode: 'element' } as const
    expect(parseCommandReply(command, { ok: true })).toEqual({ ok: true })
    expect(parseCommandReply(command, { ok: 'yes' })).toBeNull()
    expect(parseCommandReply(command, null)).toBeNull()
    expect(parseCommandReply({ type: 'markers', pins: [] }, [true])).toBeNull()
  })

  it('reads the replies that carry data', () => {
    const description = {
      route: '/',
      title: 'Plans',
      component: 'App',
      page: element(),
      tree: ['App: Card ×2']
    }
    expect(parseCommandReply({ type: 'describePage' }, description)).toEqual(description)
    expect(parseCommandReply({ type: 'describePage' }, { ...description, tree: 'App' })).toBeNull()
    const measured = {
      box: { x: 1, y: 2, width: 3, height: 4 },
      viewport: { width: 800, height: 600 }
    }
    expect(
      parseCommandReply(
        { type: 'captureBox', pinId: 'p', targetIds: [], drawings: false },
        measured
      )
    ).toEqual(measured)
    expect(
      parseCommandReply(
        { type: 'captureBox', pinId: 'p', targetIds: [], drawings: false },
        { box: null, viewport: measured.viewport }
      )
    ).toEqual({ box: null, viewport: measured.viewport })
    expect(
      parseCommandReply(
        { type: 'captureBox', pinId: 'p', targetIds: [], drawings: false },
        { ...measured, viewport: { width: 0, height: 600 } }
      )
    ).toBeNull()
    expect(parseCommandReply({ type: 'captureMode', on: true }, { ok: true })).toEqual({ ok: true })
  })
})
