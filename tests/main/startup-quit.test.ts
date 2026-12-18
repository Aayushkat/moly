import { describe, expect, it, vi } from 'vitest'
import { StartupQuit } from '../../src/main/startup-quit'

const quitEvent = (): { preventDefault: () => void } => ({ preventDefault: vi.fn() })

describe('StartupQuit', () => {
  it('lets a quit through before the lock, so a second copy still quits', () => {
    const startup = new StartupQuit()
    const event = quitEvent()
    expect(startup.hold(event)).toBe(false)
    expect(event.preventDefault).not.toHaveBeenCalled()
  })

  it('holds a quit while the app starts and hands it over once', () => {
    const startup = new StartupQuit()
    startup.begin()
    const first = quitEvent()
    const second = quitEvent()
    expect(startup.hold(first)).toBe(true)
    expect(startup.hold(second)).toBe(true)
    expect(first.preventDefault).toHaveBeenCalledOnce()
    expect(second.preventDefault).toHaveBeenCalledOnce()
    expect(startup.release()).toBe(true)
    expect(startup.release()).toBe(false)
  })

  it('has nothing to hand over when no quit came while starting', () => {
    const startup = new StartupQuit()
    startup.begin()
    expect(startup.release()).toBe(false)
  })

  it('lets quits through after the release, for the app quit handling to take', () => {
    const startup = new StartupQuit()
    startup.begin()
    startup.release()
    const event = quitEvent()
    expect(startup.hold(event)).toBe(false)
    expect(event.preventDefault).not.toHaveBeenCalled()
  })
})
