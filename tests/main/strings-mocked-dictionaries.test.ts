import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import { plural, setLanguage, t } from '../../src/renderer/src/strings/t'
import type { Translation } from '../../src/renderer/src/strings/t'

vi.mock('../../src/renderer/src/strings/ru', () => ({
  ru: {
    sidebar: {
      deletedIn: {
        one: 'Удалится через {count} день',
        few: 'Удалится через {count} дня',
        many: 'Удалится через {count} дней'
      }
    }
  } satisfies Translation<'ru'>
}))

vi.mock('../../src/renderer/src/strings/uk', () => ({
  uk: {
    sidebar: {
      deletedIn: {
        one: 'Видалиться через {count} день',
        few: 'Видалиться через {count} дні',
        many: 'Видалиться через {count} днів'
      }
    }
  } satisfies Translation<'uk'>
}))

vi.mock('../../src/renderer/src/strings/es', () => ({
  es: {
    sidebar: {
      deletedIn: { one: 'Se borra en {count} día', many: 'Se borra en {count} días' }
    }
  } satisfies Translation<'es'>
}))

vi.mock('../../src/renderer/src/strings/fr', () => ({
  fr: {
    sidebar: {
      deletedIn: { one: 'Supprimé dans {count} jour', many: 'Supprimé dans {count} jours' }
    }
  } satisfies Translation<'fr'>
}))

type DeletedIn<T extends { sidebar?: { deletedIn?: object } }> = NonNullable<
  NonNullable<T['sidebar']>['deletedIn']
>

describe('plural', () => {
  afterEach(() => setLanguage('en'))

  it('picks the Russian one, few or many form by count', () => {
    setLanguage('ru')
    expect([1, 3, 5, 11, 21, 22, 25].map((count) => plural('sidebar.deletedIn', count))).toEqual([
      'Удалится через 1 день',
      'Удалится через 3 дня',
      'Удалится через 5 дней',
      'Удалится через 11 дней',
      'Удалится через 21 день',
      'Удалится через 22 дня',
      'Удалится через 25 дней'
    ])
  })

  it('picks the Ukrainian one, few or many form by count', () => {
    setLanguage('uk')
    expect([1, 3, 5, 11, 21].map((count) => plural('sidebar.deletedIn', count))).toEqual([
      'Видалиться через 1 день',
      'Видалиться через 3 дні',
      'Видалиться через 5 днів',
      'Видалиться через 11 днів',
      'Видалиться через 21 день'
    ])
  })

  it('reads Spanish 0 as many and French 0 as one', () => {
    setLanguage('es')
    expect([0, 1, 2].map((count) => plural('sidebar.deletedIn', count))).toEqual([
      'Se borra en 0 días',
      'Se borra en 1 día',
      'Se borra en 2 días'
    ])
    setLanguage('fr')
    expect([0, 1, 2].map((count) => plural('sidebar.deletedIn', count))).toEqual([
      'Supprimé dans 0 jour',
      'Supprimé dans 1 jour',
      'Supprimé dans 2 jours'
    ])
  })

  it('asks each language for exactly the forms its counts pick', () => {
    expectTypeOf<keyof DeletedIn<Translation<'uk'>>>().toEqualTypeOf<'one' | 'few' | 'many'>()
    expectTypeOf<keyof DeletedIn<Translation<'es'>>>().toEqualTypeOf<'one' | 'many'>()
    expectTypeOf<keyof DeletedIn<Translation<'fr'>>>().toEqualTypeOf<'one' | 'many'>()
  })

  it('keeps the English one and many forms', () => {
    expect([1, 0, 3, 21].map((count) => plural('sidebar.deletedIn', count))).toEqual([
      'Deleted in 1 day',
      'Deleted in 0 days',
      'Deleted in 3 days',
      'Deleted in 21 days'
    ])
  })

  it('shows English with its own form where Russian lacks the plural', () => {
    setLanguage('ru')
    expect(plural('frontend.files', 3)).toBe('3 files')
    expect(plural('frontend.files', 1)).toBe('1 file')
  })
})

describe('t', () => {
  afterEach(() => setLanguage('en'))

  it('shows English where Russian lacks a string', () => {
    setLanguage('ru')
    expect(t('settings.close')).toBe('Close Settings')
  })
})
