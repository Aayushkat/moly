import { expect, it } from 'vitest'
import { platformSupport } from '../../src/shared/platform-support'

it('supports strict homes and self-update on macOS only', () => {
  expect(platformSupport('mac')).toEqual({ strictHome: true, selfUpdate: true })
  expect(platformSupport('windows')).toEqual({ strictHome: false, selfUpdate: false })
})
