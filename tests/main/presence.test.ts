import { expect, it, vi } from 'vitest'
import manifest from '../../package.json'
import { appUserModelId, hideTestWindow, present, testHidden } from '../../src/main/presence'

it('testHidden is true only for "1"', () => {
  expect(testHidden({ MOLY_TEST_HIDDEN: '1' })).toBe(true)
  for (const value of [undefined, '', '0', 'true', 'yes', '01', ' 1', '1 ']) {
    expect(testHidden({ MOLY_TEST_HIDDEN: value })).toBe(false)
  }
})

function fakeWindow(minimized: boolean): {
  calls: string[]
  window: Parameters<typeof present>[0]
} {
  const calls: string[] = []
  const record = (name: string) => () => void calls.push(name)
  return {
    calls,
    window: {
      show: vi.fn(record('show')),
      showInactive: vi.fn(record('showInactive')),
      restore: vi.fn(record('restore')),
      focus: vi.fn(record('focus')),
      isMinimized: () => minimized
    }
  }
}

it.each(['mac', 'windows'] as const)('a hidden window on %s shows without focus', (platform) => {
  const { window, calls } = fakeWindow(true)
  present(window, true, platform)
  expect(calls).toEqual(['showInactive'])
})

it('macOS only shows the window', () => {
  const { window, calls } = fakeWindow(true)
  present(window, false, 'mac')
  expect(calls).toEqual(['show'])
})

it.each([
  [true, ['restore', 'show', 'focus']],
  [false, ['show', 'focus']]
])('Windows raises a window minimised %s and focuses it', (minimized, expected) => {
  const { window, calls } = fakeWindow(minimized)
  present(window, false, 'windows')
  expect(calls).toEqual(expected)
})

it.each(['mac', 'windows'] as const)('a test window on %s draws nothing', (platform) => {
  const window = { setOpacity: vi.fn(), setIgnoreMouseEvents: vi.fn(), setSkipTaskbar: vi.fn() }
  hideTestWindow(window, platform)
  expect(window.setOpacity).toHaveBeenCalledExactlyOnceWith(0)
  expect(window.setIgnoreMouseEvents).toHaveBeenCalledExactlyOnceWith(true)
  if (platform === 'windows') expect(window.setSkipTaskbar).toHaveBeenCalledExactlyOnceWith(true)
  else expect(window.setSkipTaskbar).not.toHaveBeenCalled()
})

it('names the Windows app by the installer appId when packaged and by its executable otherwise', () => {
  const exe = 'C:\\x\\Moly Lab.exe'
  expect(appUserModelId('windows', true, exe)).toBe(manifest.build.appId)
  expect(appUserModelId('windows', false, exe)).toBe(exe)
  expect(appUserModelId('mac', true, exe)).toBeNull()
})
