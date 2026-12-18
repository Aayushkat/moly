import { expect, it, vi } from 'vitest'
import {
  languageFollower,
  resolveAppLanguage,
  summaryLanguageName
} from '../../src/shared/app-language'

it('follows the system language when Moly has it, else English', () => {
  expect(resolveAppLanguage('system', 'ru-RU')).toBe('ru')
  expect(resolveAppLanguage('system', 'uk-UA')).toBe('uk')
  expect(resolveAppLanguage('system', 'es-MX')).toBe('es')
  expect(resolveAppLanguage('system', 'fr-CA')).toBe('fr')
  expect(resolveAppLanguage('system', 'en-GB')).toBe('en')
  expect(resolveAppLanguage('system', 'de-DE')).toBe('en')
  expect(resolveAppLanguage('system', 'not a locale')).toBe('en')
})

it('keeps Ukrainian and Russian apart whatever country the system names', () => {
  expect(resolveAppLanguage('system', 'ru-UA')).toBe('ru')
  expect(resolveAppLanguage('system', 'uk-RU')).toBe('uk')
})

it('keeps a chosen language whatever the system speaks', () => {
  expect(resolveAppLanguage('en', 'ru-RU')).toBe('en')
  expect(resolveAppLanguage('ru', 'de-DE')).toBe('ru')
  expect(resolveAppLanguage('fr', 'uk-UA')).toBe('fr')
})

it('shows a language only when the setting changes', () => {
  const show = vi.fn()
  const follow = languageFollower('system', 'uk-UA', show)
  follow('system')
  expect(show).not.toHaveBeenCalled()
  follow('fr')
  follow('fr')
  follow('system')
  expect(show.mock.calls).toEqual([['fr'], ['uk']])
})

it('writes summaries in the language Moly shows until another is chosen', () => {
  expect(summaryLanguageName({ language: 'system', summaryLanguage: null }, 'de-DE')).toBe(
    'English'
  )
  expect(summaryLanguageName({ language: 'ru', summaryLanguage: null }, 'de-DE')).toBe('Russian')
  expect(summaryLanguageName({ language: 'ru', summaryLanguage: 'de' }, 'uk-UA')).toBe('German')
})
