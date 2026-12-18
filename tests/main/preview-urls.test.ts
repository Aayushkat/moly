import { describe, expect, it } from 'vitest'
import {
  chromeUserAgent,
  isAllowedPreviewUrl,
  normalizeTypedUrl
} from '../../src/main/preview/urls'

describe('normalizeTypedUrl', () => {
  it.each([
    ['localhost:5173', 'http://localhost:5173'],
    ['[::1]:8080', 'http://[::1]:8080'],
    ['LOCALHOST:3000', 'http://LOCALHOST:3000'],
    ['localhost.evil.com:3000', 'https://localhost.evil.com:3000'],
    ['127.0.0.1:3000/x', 'http://127.0.0.1:3000/x'],
    ['example.com:8080', 'https://example.com:8080'],
    ['devbox:3000/x', 'https://devbox:3000/x'],
    ['0.0.0.0:3000', 'http://0.0.0.0:3000'],
    ['example.com', 'https://example.com'],
    ['  https://example.com/x  ', 'https://example.com/x'],
    ['about:blank', 'about:blank']
  ])('%s → %s', (input, expected) => expect(normalizeTypedUrl(input)).toBe(expected))
  it.each([
    'localhost:3000@evil.com',
    'localhost@evil.com',
    '127.0.0.1@evil.com',
    'https://user@example.com',
    'http://:password@localhost:3000'
  ])('refuses credentials in %s', (input) => {
    if (input.startsWith('http')) expect(isAllowedPreviewUrl(input)).toBe(false)
    expect(() => normalizeTypedUrl(input)).toThrow(
      'Only http, https and about: pages can open in the preview'
    )
  })
  it.each(['file:///etc/passwd', 'javascript:alert(1)', 'chrome://settings', 'data:text/html,hi'])(
    'refuses %s',
    (input) => {
      expect(isAllowedPreviewUrl(input)).toBe(false)
      expect(() => normalizeTypedUrl(input)).toThrow(
        'Only http, https and about: pages can open in the preview'
      )
    }
  )
  it('removes only the app and Electron UA tokens', () => {
    expect(
      chromeUserAgent(
        'Mozilla/5.0 (KHTML, like Gecko) MolyLab/0.1.0 Chrome/142.0.0.0 Electron/45.0.0 Safari/537.36'
      )
    ).toBe('Mozilla/5.0 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36')
  })
})
