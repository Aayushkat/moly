import { describe, expect, it } from 'vitest'
import { chooseSystemLocale } from '../../src/shared/system-locale'

describe('chooseSystemLocale', () => {
  it('takes the display language on Windows even when a keyboard language is listed first', () => {
    expect(chooseSystemLocale('windows', 'en-US', ['ru-RU', 'en-US'])).toBe('en-US')
  })

  it('takes the first preferred language on macOS', () => {
    expect(chooseSystemLocale('mac', 'en-US', ['uk-UA', 'en-US'])).toBe('uk-UA')
  })

  it('falls back to the display language on macOS when no language is preferred', () => {
    expect(chooseSystemLocale('mac', 'fr-FR', [])).toBe('fr-FR')
  })
})
