// @vitest-environment jsdom
import { act, createElement, type ComponentProps } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { Composer } from '../../src/renderer/src/components/aui/Composer'
import type { MenuSkill } from '../../src/renderer/src/skill-menu'
import { render, get, click, stubScrollIntoView } from '../fixtures/dom'

const draft = vi.hoisted(() => ({ text: '', listeners: new Set<() => void>() }))
const write = (text: string): void => {
  draft.text = text
  for (const listener of draft.listeners) listener()
}

vi.mock('@assistant-ui/react', async () => {
  const { createElement, useSyncExternalStore } = await import('react')
  const useDraft = (): string =>
    useSyncExternalStore(
      (listener) => {
        draft.listeners.add(listener)
        return () => draft.listeners.delete(listener)
      },
      () => draft.text
    )
  return {
    useAui: () => ({ composer: () => ({ setText: write }) }),
    useAuiState: (select: (state: { composer: { isEmpty: boolean; text: string } }) => unknown) =>
      select({ composer: { isEmpty: useDraft() === '', text: useDraft() } }),
    ComposerPrimitive: {
      Root: 'div',
      Send: 'button',
      Input: ({ onKeyDown, ref }: ComponentProps<'textarea'>) =>
        createElement('textarea', { onKeyDown, ref, value: useDraft(), onChange: () => {} })
    }
  }
})

const SKILLS: MenuSkill[] = [
  { name: 'review', description: 'Check a diff', pack: 'Review pack', calls: 4 },
  { name: 'deploy', description: 'Ship it', calls: 1 },
  { name: 'plan', description: 'Write a plan', calls: 0 }
]

beforeEach(() => {
  stubScrollIntoView()
  write('')
})

const props = (
  overrides: Partial<ComponentProps<typeof Composer>>
): ComponentProps<typeof Composer> => ({
  images: [],
  chips: {
    attach: vi.fn(() => null),
    attachOffer: vi.fn(() => null),
    dismissOffer: vi.fn(),
    handleImagePaste: vi.fn(),
    pasteFile: vi.fn(),
    remove: vi.fn(),
    edit: vi.fn(),
    prune: (text: string) => text,
    hold: vi.fn(),
    pasteHeld: vi.fn(() => null),
    pasteText: vi.fn(() => null),
    dismissRemoved: vi.fn()
  },
  offer: null,
  removed: null,
  placeholder: '',
  autoFocus: false,
  onAutoFocusHandled: vi.fn(),
  running: false,
  onStop: vi.fn(),
  agent: 'claude',
  skills: SKILLS,
  onOpenSkills: vi.fn(),
  children: null,
  ...overrides
})

const mount = (
  overrides: Partial<ComponentProps<typeof Composer>> = {}
): ReturnType<typeof render> => render(createElement(Composer, props(overrides)))

function press(container: HTMLElement, key: string): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  act(() => get(container, 'textarea').dispatchEvent(event))
  return event
}

const options = (container: HTMLElement): string[] =>
  [...container.querySelectorAll('[role="option"]')].map((option) => option.textContent ?? '')
const selected = (container: HTMLElement): string | undefined =>
  container.querySelector('[aria-selected="true"] span')?.textContent?.slice(1)

it('opens on / with name, description and pack, and stays closed for ordinary text', () => {
  const { container } = mount()
  expect(container.querySelector('[role="listbox"]')).toBeNull()
  act(() => write('hello'))
  expect(container.querySelector('[role="listbox"]')).toBeNull()
  act(() => write('/'))
  expect(options(container)).toEqual([
    '/reviewCheck a diffReview pack',
    '/deployShip it',
    '/planWrite a plan'
  ])
})

it('filters as the user types and says so when nothing matches', () => {
  const { container } = mount()
  act(() => write('/pla'))
  expect(options(container)).toEqual(['/planWrite a plan'])
  act(() => write('/zzz'))
  expect(options(container)).toEqual([])
  expect(container.textContent).toContain('No skills match.')
})

it('moves with the arrow keys and inserts with Enter without sending', () => {
  const { container } = mount()
  act(() => write('/'))
  expect(selected(container)).toBe('review')
  expect(press(container, 'ArrowDown').defaultPrevented).toBe(true)
  expect(selected(container)).toBe('deploy')
  press(container, 'ArrowUp')
  press(container, 'ArrowUp')
  expect(selected(container)).toBe('plan')
  const enter = press(container, 'Enter')
  expect(enter.defaultPrevented).toBe(true)
  expect(draft.text).toBe('/plan ')
  expect(container.querySelector('[role="listbox"]')).toBeNull()
})

it('inserts with Tab and with a click', () => {
  const { container } = mount()
  act(() => write('/de'))
  press(container, 'Tab')
  expect(draft.text).toBe('/deploy ')
  act(() => write('/'))
  click(container.querySelectorAll<HTMLElement>('[role="option"]')[2])
  expect(draft.text).toBe('/plan ')
})

it('closes on Escape until the text changes', () => {
  const { container } = mount()
  act(() => write('/re'))
  const escape = press(container, 'Escape')
  expect(escape.defaultPrevented).toBe(true)
  expect(container.querySelector('[role="listbox"]')).toBeNull()
  act(() => write('/rev'))
  expect(options(container)).toHaveLength(1)
})

it('reopens after Escape when the same text is typed again', () => {
  const { container } = mount()
  act(() => write('/'))
  press(container, 'Escape')
  expect(container.querySelector('[role="listbox"]')).toBeNull()
  act(() => write(''))
  act(() => write('/'))
  expect(options(container)).toHaveLength(3)
})

it('puts the cursor after the inserted skill', () => {
  const { container } = mount()
  act(() => write('/pla'))
  press(container, 'Enter')
  const input = get(container, 'textarea')
  expect(input.selectionStart).toBe('/plan '.length)
  expect(document.activeElement).toBe(input)
})

it('moves the highlight to the hovered option', () => {
  const { container } = mount()
  act(() => write('/'))
  const option = container.querySelectorAll<HTMLElement>('[role="option"]')[1]
  act(() => option.dispatchEvent(new MouseEvent('mousemove', { bubbles: true })))
  expect(selected(container)).toBe('deploy')
})

it('uses $ and inserts $name in a Codex session', () => {
  const { container } = mount({ agent: 'codex' })
  act(() => write('/'))
  expect(container.querySelector('[role="listbox"]')).toBeNull()
  act(() => write('$'))
  press(container, 'Enter')
  expect(draft.text).toBe('$review ')
})

it('sends on Enter when no skill matches', () => {
  const { container } = mount()
  act(() => write('/zzz'))
  expect(press(container, 'Enter').defaultPrevented).toBe(false)
})

it('sends a command that only matches descriptions instead of replacing it', () => {
  const { container } = mount({
    skills: [{ name: 'tidy', description: 'Pick the model for a task', calls: 1 }]
  })
  act(() => write('/model'))
  expect(options(container)).toHaveLength(1)
  expect(press(container, 'Enter').defaultPrevented).toBe(false)
  expect(press(container, 'Tab').defaultPrevented).toBe(false)
  expect(draft.text).toBe('/model')
})

it('inserts a description-only match the user moved to on purpose', () => {
  const { container } = mount({
    skills: [
      { name: 'review', description: 'Check a diff', calls: 2 },
      { name: 'deploy', description: 'Ship it, then review logs', calls: 1 }
    ]
  })
  act(() => write('/rev'))
  press(container, 'ArrowDown')
  expect(selected(container)).toBe('deploy')
  expect(press(container, 'Enter').defaultPrevented).toBe(true)
  expect(draft.text).toBe('/deploy ')
})

it('says no skills are turned on and links to this place in Skills', () => {
  const onOpenSkills = vi.fn()
  const { container } = mount({ skills: [], onOpenSkills })
  act(() => write('/'))
  expect(container.textContent).toContain('No skills are turned on here.')
  click(get(container, 'button[class="link"]'))
  expect(onOpenSkills).toHaveBeenCalledOnce()
})

it('stays closed until Moly has skills data', () => {
  const { container } = mount({ skills: null })
  act(() => write('/'))
  expect(container.textContent).not.toContain('No skills')
})
