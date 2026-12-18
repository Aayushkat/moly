import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseState, StateStore } from '../../src/main/store'
import { ThemeService } from '../../src/main/theme'
import type { MolyEvent, Settings } from '../../src/shared/types'

class NativeTheme extends EventEmitter {
  themeSource: 'light' | 'dark' | 'system' = 'system'
  shouldUseDarkColors = false
}
const directories: string[] = []
const stores: StateStore[] = []
afterEach(async () => {
  for (const store of stores.splice(0)) await store.flush().catch(() => undefined)
  directories.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }))
})
interface ThemeFixture {
  theme: ThemeService
  store: StateStore
  native: NativeTheme
  events: MolyEvent[]
}

function fixture(appearance: Settings['appearance'] = 'system'): ThemeFixture {
  const directory = mkdtempSync(join(tmpdir(), 'moly-theme-'))
  directories.push(directory)
  const store = new StateStore(join(directory, 'state.json'))
  stores.push(store)
  store.update((state) => {
    state.settings.appearance = appearance
  })
  const native = new NativeTheme()
  const events: MolyEvent[] = []
  const theme = new ThemeService({ store, native, emit: (event) => events.push(event) })
  return { theme, store, native, events }
}

describe('ThemeService', () => {
  it('appearance sets the resolved theme and system follows nativeTheme.shouldUseDarkColors', () => {
    const { theme, store, native, events } = fixture()
    expect(theme.resolved()).toBe('light')
    expect(native.themeSource).toBe('system')
    native.shouldUseDarkColors = true
    native.emit('updated')
    native.emit('updated')
    expect(theme.resolved()).toBe('dark')
    expect(events).toEqual([{ type: 'theme', resolved: 'dark' }])
    expect(theme.updateSettings({ appearance: 'light' }).settings.appearance).toBe('light')
    expect(store.get().settings.appearance).toBe('light')
    expect(native.themeSource).toBe('light')
    expect(theme.resolved()).toBe('light')
    native.shouldUseDarkColors = false
    native.emit('updated')
    native.shouldUseDarkColors = true
    native.emit('updated')
    theme.updateSettings({ appearance: 'light' })
    expect(events).toHaveLength(2)
    theme.updateSettings({ appearance: 'system' })
    expect(theme.resolved()).toBe('dark')
    expect(events).toHaveLength(3)
    theme.dispose()
    expect(native.listenerCount('updated')).toBe(0)
  })

  it('keeps distinct palettes when the native scheme stays dark', () => {
    const { theme, native, events } = fixture('aurora')
    expect(native.themeSource).toBe('dark')
    expect(theme.resolved()).toBe('aurora')
    const saved = theme.updateSettings({ appearance: 'mono' })
    expect(parseState(JSON.stringify(saved))?.settings.appearance).toBe('mono')
    expect(native.themeSource).toBe('dark')
    native.emit('updated')
    theme.updateSettings({ keepAwake: 'off' })
    theme.updateSettings({ appearance: 'dark' })
    expect(events).toEqual([
      { type: 'theme', resolved: 'mono' },
      { type: 'theme', resolved: 'dark' }
    ])
    theme.dispose()
  })

  it('applies a stored explicit choice at construction', () => {
    const { theme, native, events } = fixture('dark')
    expect(native.themeSource).toBe('dark')
    expect(theme.resolved()).toBe('dark')
    expect(events).toEqual([])
    theme.dispose()
  })
})

it('an appearance change commits once and a failed write leaves the theme unchanged', () => {
  const { theme, store, native, events } = fixture()
  const changed = vi.fn()
  store.onChange(changed)
  theme.updateSettings({ appearance: 'dark' })
  expect(changed).toHaveBeenCalledTimes(1)
  expect(native.themeSource).toBe('dark')
  const write = vi.spyOn(store, 'update').mockImplementation(() => {
    throw new Error('disk unavailable')
  })
  expect(() => theme.updateSettings({ appearance: 'light' })).toThrow('disk unavailable')
  expect(native.themeSource).toBe('dark')
  expect(events).toEqual([{ type: 'theme', resolved: 'dark' }])
  write.mockRestore()
  theme.dispose()
})
