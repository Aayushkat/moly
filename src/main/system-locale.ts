import { app } from 'electron'
import { chooseSystemLocale } from '../shared/system-locale'
import { platform } from './platform'

export function systemLocale(): string {
  return chooseSystemLocale(platform, app.getLocale(), app.getPreferredSystemLanguages())
}
