import type { AppLanguage } from '../../shared/app-language'
import {
  SUMMARY_LANGUAGES,
  languageName,
  type SummaryLanguage
} from '../../shared/summary-language'
import type { Choice } from './orchestrator-settings-view'
import { t } from './strings/t'

export function summaryLanguageChoices(appLanguage: AppLanguage): Choice<SummaryLanguage | null>[] {
  const languages = SUMMARY_LANGUAGES.map((code) => ({
    value: code,
    label: languageName(code),
    line: null
  })).sort((a, b) => a.label.localeCompare(b.label, 'en'))
  const sameAsMoly = t('settings.summarySameAsMoly', { language: languageName(appLanguage) })
  return [{ value: null, label: sameAsMoly, line: null }, ...languages]
}
