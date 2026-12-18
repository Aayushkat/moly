// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { markPlatform } from '../../src/renderer/src/platform'
import { mockMoly } from '../fixtures/dom'

it('markPlatform puts the window platform on the element', () => {
  mockMoly({ platform: 'windows' })
  const element = document.createElement('html')
  markPlatform(element)
  expect(element.dataset.platform).toBe('windows')
})
