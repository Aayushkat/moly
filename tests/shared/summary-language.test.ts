import { expect, it } from 'vitest'
import { localeLanguage } from '../../src/shared/summary-language'

it('keeps the Chinese script of the system locale', () => {
  expect(localeLanguage('zh-TW')).toBe('zh-Hant')
  expect(localeLanguage('zh-CN')).toBe('zh-Hans')
  expect(localeLanguage('nb-NO')).toBe('nb')
  expect(localeLanguage('no-NO')).toBe('nb')
})
