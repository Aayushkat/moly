// @vitest-environment jsdom
import { act, createElement, createRef } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { RowMenu } from '../../src/renderer/src/components/RowMenu'
import { click, get, render } from '../fixtures/dom'

afterEach(() => vi.restoreAllMocks())

function box(
  element: Element,
  rect: { top: number; bottom: number; left: number; right: number }
): void {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({ ...rect } as DOMRect)
  vi.spyOn(element, 'getClientRects').mockReturnValue([rect] as unknown as DOMRectList)
}

function setup(): { container: HTMLElement; row: HTMLDivElement; more: HTMLButtonElement } {
  const contextTarget = createRef<HTMLDivElement>()
  const item = createElement('button', { type: 'button', role: 'menuitem' }, 'Act')
  const menuProps = { label: 'Row actions', className: '', contextTarget, children: item }
  const { container } = render(
    createElement('div', { ref: contextTarget }, createElement(RowMenu, menuProps))
  )
  const row = get(container, 'div')
  return { container, row, more: get(container, 'button[aria-label="Row actions"]') }
}

const menu = (container: ParentNode): HTMLElement | null =>
  container.querySelector<HTMLElement>('[role=menu]')

it('opens fixed under its ⋯ button, right-aligned to it, so a scrolling parent cannot clip it', async () => {
  const { container, more } = setup()
  box(more, { top: 100, bottom: 124, left: 276, right: 300 })
  await click(more)
  expect(menu(container)?.style).toMatchObject({ position: 'fixed', top: '128px', left: '124px' })
})

it('anchors to the row when its button is hidden and the menu opens on right-click', async () => {
  const { container, row } = setup()
  box(row, { top: 200, bottom: 230, left: 0, right: 500 })
  await act(async () => {
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))
  })
  expect(menu(container)?.style).toMatchObject({ top: '234px', left: '324px' })
})

it('closes when a parent scroll moves the row, not when something else scrolls', async () => {
  const { container, more } = setup()
  box(more, { top: 100, bottom: 124, left: 276, right: 300 })
  await click(more)
  await act(async () => {
    document.body.append(document.createElement('div'))
    document.body.lastElementChild?.dispatchEvent(new Event('scroll'))
    container.dispatchEvent(new Event('scroll'))
  })
  expect(menu(container)).not.toBeNull()
  box(more, { top: 80, bottom: 104, left: 276, right: 300 })
  await act(async () => {
    container.dispatchEvent(new Event('scroll'))
  })
  expect(menu(container)).toBeNull()
})

it('stays open when the menu itself scrolls', async () => {
  const { container, more } = setup()
  box(more, { top: 100, bottom: 124, left: 276, right: 300 })
  await click(more)
  box(more, { top: 80, bottom: 104, left: 276, right: 300 })
  await act(async () => {
    menu(container)?.dispatchEvent(new Event('scroll'))
  })
  expect(menu(container)).not.toBeNull()
})

it('returns focus to the ⋯ button after an item is chosen', async () => {
  const { container, more } = setup()
  box(more, { top: 100, bottom: 124, left: 276, right: 300 })
  await click(more)
  await click(get(container, 'button[role=menuitem]'))
  expect(menu(container)).toBeNull()
  expect(document.activeElement).toBe(more)
})
