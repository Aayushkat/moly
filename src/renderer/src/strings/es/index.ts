import type { Translation } from '../t'
import { accountsAndSettings } from './accounts-and-settings'
import { chat } from './chat'
import { errorsAndIntegrations } from './errors-and-integrations'
import { orchestrator } from './orchestrator'
import { rest } from './rest'
import { skills } from './skills'
import { work } from './work'

export const es: Translation<'es'> = {
  ...orchestrator,
  ...skills,
  ...errorsAndIntegrations,
  ...chat,
  ...work,
  ...accountsAndSettings,
  ...rest
}
