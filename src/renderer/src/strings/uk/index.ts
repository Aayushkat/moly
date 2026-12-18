import type { Translation } from '../t'
import { accountsAndSettings } from './accounts-and-settings'
import { chat } from './chat'
import { errorsAndIntegrations } from './errors-and-integrations'
import { orchestrator } from './orchestrator'
import { rest } from './rest'
import { skills } from './skills'
import { work } from './work'

export const uk: Translation<'uk'> = {
  ...orchestrator,
  ...skills,
  ...errorsAndIntegrations,
  ...chat,
  ...work,
  ...accountsAndSettings,
  ...rest
}
