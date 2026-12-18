import { shortcutLabel } from '../../shared/shortcuts'
import { currentPlatform } from './platform'
import { t } from './strings/t'

export function shortcutTooltip(name: string, binding: string | undefined): string {
  return binding
    ? t('shortcuts.nameKey', { name, key: shortcutLabel(binding, currentPlatform()) })
    : name
}

export function placeLabel(name: string, needsYou: boolean): string {
  return needsYou ? t('sidebar.placeNeedsYou', { name }) : name
}
