// Languages offered for agent-written summaries, as BCP 47 tags Intl can name.
export const SUMMARY_LANGUAGES = [
  'ar',
  'bg',
  'bn',
  'ca',
  'cs',
  'da',
  'de',
  'el',
  'en',
  'es',
  'et',
  'fa',
  'fi',
  'fr',
  'he',
  'hi',
  'hr',
  'hu',
  'id',
  'it',
  'ja',
  'ko',
  'lt',
  'lv',
  'ms',
  'nb',
  'nl',
  'pl',
  'pt',
  'ro',
  'ru',
  'sk',
  'sl',
  'sr',
  'sv',
  'th',
  'tr',
  'uk',
  'vi',
  'zh-Hans',
  'zh-Hant'
] as const

export type SummaryLanguage = (typeof SUMMARY_LANGUAGES)[number]

const ENGLISH_NAMES = new Intl.DisplayNames(['en'], { type: 'language' })

// The language of a locale such as "uk-UA"; Chinese keeps its script, as Simplified and
// Traditional are written differently, and Norwegian is written as Bokmål unless Nynorsk is set.
// English when the locale cannot be read.
export function localeLanguage(locale: string): string {
  try {
    const { language, script } = new Intl.Locale(locale).maximize()
    if (language === 'zh' && script) return `zh-${script}`
    return language === 'no' ? 'nb' : language
  } catch {
    return 'en'
  }
}

export function languageName(code: string): string {
  return ENGLISH_NAMES.of(code) ?? code
}
