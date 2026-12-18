import { languageName, localeLanguage, type SummaryLanguage } from './summary-language'

export const APP_LANGUAGES = ['en', 'ru', 'uk', 'es', 'fr'] as const

export type AppLanguage = (typeof APP_LANGUAGES)[number]

export const APP_LANGUAGE_SETTINGS = ['system', ...APP_LANGUAGES] as const

export type AppLanguageSetting = (typeof APP_LANGUAGE_SETTINGS)[number]

function isAppLanguage(code: string): code is AppLanguage {
  return APP_LANGUAGES.some((language) => language === code)
}

// The chosen language, else the system's when Moly has it, else English.
export function resolveAppLanguage(setting: AppLanguageSetting, systemLocale: string): AppLanguage {
  if (setting !== 'system') return setting
  const language = localeLanguage(systemLocale)
  return isAppLanguage(language) ? language : 'en'
}

// Shows the language a setting resolves to each time the setting changes, from the one in use.
export function languageFollower(
  shown: AppLanguageSetting,
  systemLocale: string,
  show: (language: AppLanguage) => void
): (setting: AppLanguageSetting) => void {
  return (setting) => {
    if (setting === shown) return
    shown = setting
    show(resolveAppLanguage(setting, systemLocale))
  }
}

// The English name of the language summaries are written in: the chosen one, else Moly's own.
export function summaryLanguageName(
  settings: { language: AppLanguageSetting; summaryLanguage: SummaryLanguage | null },
  systemLocale: string
): string {
  return languageName(
    settings.summaryLanguage ?? resolveAppLanguage(settings.language, systemLocale)
  )
}
