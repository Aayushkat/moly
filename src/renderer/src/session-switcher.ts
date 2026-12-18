export const SWITCHER_DELAY_MS = 200

export interface SwitcherView {
  ids: string[]
  index: number
  shown: boolean
}

function wrap(index: number, count: number): number {
  return ((index % count) + count) % count
}

// The row the first step lands on: next of the open session, or the last row going back. With no
// open session (Board) the first row is next.
export function startIndex(ids: string[], selected: string | null, step: 1 | -1): number {
  const from = selected === null ? -1 : ids.indexOf(selected)
  if (from < 0) return step === 1 ? 0 : ids.length - 1
  return wrap(from + step, ids.length)
}

export interface SwitcherController {
  step(ids: string[], selected: string | null, step: 1 | -1): void
  move(step: 1 | -1): void
  point(index: number): void
  release(): string | null
  cancel(): void
  active(): boolean
}

// The list shows only once the shortcut's modifier has been held for the delay, so a quick tap
// never flashes it.
export function createSessionSwitcher(
  onChange: (view: SwitcherView | null) => void
): SwitcherController {
  let current: SwitcherView | null = null
  let timer: ReturnType<typeof setTimeout> | undefined

  const set = (next: SwitcherView | null): void => {
    current = next
    onChange(next)
  }
  const end = (): void => {
    clearTimeout(timer)
    timer = undefined
    set(null)
  }

  const move = (step: 1 | -1): void => {
    if (current) set({ ...current, index: wrap(current.index + step, current.ids.length) })
  }

  return {
    step(ids, selected, step) {
      if (current) return move(step)
      if (ids.length < 2) return
      set({ ids, index: startIndex(ids, selected, step), shown: false })
      timer = setTimeout(() => current && set({ ...current, shown: true }), SWITCHER_DELAY_MS)
    },
    move,
    point(index) {
      if (current && current.index !== index) set({ ...current, index })
    },
    release() {
      const id = current?.ids[current.index] ?? null
      if (current) end()
      return id
    },
    cancel() {
      if (current) end()
    },
    active: () => current !== null
  }
}
