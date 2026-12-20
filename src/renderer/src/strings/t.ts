import type { en } from './en'
import { english, fill, find, windowsTwin, type StringKey, type Vars } from './english'
import { es } from './es'
import { windowsEs } from './es/windows'
import { fr } from './fr'
import { windowsFr } from './fr/windows'
import { ru } from './ru'
import { windowsRu } from './ru/windows'
import { uk } from './uk'
import { windowsUk } from './uk/windows'

export { setCopyPlatform, tEnglish, type StringKey, type Vars } from './english'

type PluralForm = 'one' | 'few' | 'many'

// The plural forms each language's counts pick from.
type PluralForms = {
  ru: 'one' | 'few' | 'many'
  uk: 'one' | 'few' | 'many'
  es: 'one' | 'many'
  fr: 'one' | 'many'
}

type DictionaryLanguage = keyof PluralForms

// Every language Moly holds strings for; the ones a person can pick are AppLanguage.
type StringsLanguage = 'en' | DictionaryLanguage

// English plural nodes hold one and many, and zero where a count of none reads differently.
type IsPlural<T> = T extends { one: string; many: string }
  ? [Exclude<keyof T, 'zero' | 'one' | 'many'>] extends [never]
    ? true
    : false
  : false

type Optional<T, Forms extends PluralForm> = {
  [K in keyof T]?: T[K] extends string
    ? string
    : IsPlural<T[K]> extends true
      ? { [F in keyof T[K] | Forms]: string }
      : Optional<T[K], Forms>
}

// English's shape with any key left out; a key English lacks is a type error. A plural node is
// translated whole, with every form the language's counts pick from.
export type Translation<Language extends DictionaryLanguage> = Optional<
  typeof en,
  PluralForms[Language]
>

const translations: { [L in DictionaryLanguage]: Translation<L> } = { ru, uk, es, fr }

// Each language's wording of the English Windows twins.
const windowsTranslations: { [L in DictionaryLanguage]: Translation<L> } = {
  ru: windowsRu,
  uk: windowsUk,
  es: windowsEs,
  fr: windowsFr
}

let language: StringsLanguage = 'en'

export const listNames = (names: readonly string[]): string =>
  new Intl.ListFormat(language, { type: 'conjunction' }).format(names)

export function setLanguage(next: StringsLanguage): void {
  language = next
}

export function currentLanguage(): StringsLanguage {
  return language
}

// A string missing in the current language shows in English. On Windows a string with a Windows
// twin is looked up among the language's twins, so a translation never shows a macOS word there.
function show(key: string, englishKey: StringKey, vars: Vars, of = language): string {
  const dictionary = windowsTwin(englishKey) === undefined ? translations : windowsTranslations
  const translated = of === 'en' ? undefined : find(dictionary[of], key)
  return translated === undefined
    ? fill(english(englishKey), englishKey, 'en', vars)
    : fill(translated, key, of, vars)
}

export function t(key: StringKey, vars: Vars = {}): string {
  return show(key, key, vars)
}

export function tIn(of: StringsLanguage, key: StringKey): string {
  return show(key, key, {}, of)
}

const MARK = '\u0000'

// The sentence split around the named variables, so a caller can set those in their own style.
export function tAround(key: StringKey, names: readonly string[]): string[] {
  return t(key, Object.fromEntries(names.map((name) => [name, MARK]))).split(MARK)
}

export type PluralBase<Key> = Key extends `${infer Base}.one`
  ? `${Base}.many` extends StringKey
    ? Base
    : never
  : never

// Counts are whole numbers, so Intl's other is the plural of a language without few or many,
// and reads as many.
function pluralForm(of: StringsLanguage, count: number): PluralForm {
  const category = new Intl.PluralRules(of).select(count)
  return category === 'one' || category === 'few' ? category : 'many'
}

// plural split around the named variables, like tAround.
export function pluralAround(
  key: PluralBase<StringKey>,
  count: number,
  names: readonly string[]
): string[] {
  return plural(key, count, Object.fromEntries(names.map((name) => [name, MARK]))).split(MARK)
}

export function plural(key: PluralBase<StringKey>, count: number, vars: Vars = {}): string {
  const englishForm = count === 1 ? 'one' : 'many'
  return show(`${key}.${pluralForm(language, count)}`, `${key}.${englishForm}`, {
    count,
    ...vars
  })
}
