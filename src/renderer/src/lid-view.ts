import type {
  LidClosed,
  LidPutBack,
  LidStatus,
  LidValues,
  PowerSource,
  Settings
} from '../../shared/types'
import type { Choice } from './orchestrator-settings-view'
import { t, type StringKey } from './strings/t'

// Windows' LIDACTION indexes, in order.
const ACTIONS = ['nothing', 'sleep', 'hibernate', 'shutDown'] as const

// asking: macOS' administrator prompt is open for the sleep permission.
export type LidStateKind = 'holding' | 'restored' | 'refused' | 'asking'

export interface LidState {
  kind: LidStateKind
  text: string
}

export function lidChoices(): Choice<LidClosed>[] {
  return [
    { value: 'sleep', label: t('settings.lid.sleep'), line: t('settings.lid.sleepLine') },
    { value: 'adapter', label: t('settings.lid.adapter'), line: t('settings.lid.adapterLine') },
    {
      value: 'battery',
      label: t('settings.lid.battery'),
      line: t('settings.lid.batteryLine'),
      warning: true
    }
  ]
}

/** The row's line: why it is dimmed, or what the chosen value means. */
export function lidLine({
  keepAwake,
  lidClosed
}: Pick<Settings, 'keepAwake' | 'lidClosed'>): string {
  if (keepAwake === 'off') return t('settings.lid.off')
  return t(ROW_LINES[lidClosed])
}

const ROW_LINES = {
  sleep: 'settings.lid.sleepRow',
  adapter: 'settings.lid.adapterRow',
  battery: 'settings.lid.batteryLine'
} as const satisfies Record<LidClosed, StringKey>

/** What Moly has done to the lid, said under the row; null while it has done nothing. */
export function lidState(
  status: LidStatus,
  { keepAwake, lidClosed }: Pick<Settings, 'keepAwake' | 'lidClosed'>
): LidState | null {
  const chosen = keepAwake !== 'off' && lidClosed !== 'sleep'
  switch (status.state) {
    case 'untouched':
      return null
    case 'holding':
      return {
        kind: 'holding',
        text: t('settings.lid.holding', {
          where: whereOf(status.sources),
          setting: settingOf(status.original, status.sources)
        })
      }
    case 'refused':
      return {
        kind: 'refused',
        text: t('settings.lid.refused', { where: whereOf(status.sources) })
      }
    case 'restored':
      return {
        kind: 'restored',
        text: t(chosen ? 'settings.lid.restoredAgain' : 'settings.lid.restored', {
          setting: settingOf(status.original, BOTH)
        })
      }
    case 'sleep-off':
      return { kind: 'holding', text: t('settings.lid.mac.holding') }
    case 'sleep-on':
      return {
        kind: 'restored',
        text: t(chosen ? 'settings.lid.mac.restoredAgain' : 'settings.lid.mac.restored')
      }
    case 'needs-permission':
      return { kind: 'refused', text: t('settings.lid.mac.needsPermission') }
    case 'sudo-refused':
      return { kind: 'refused', text: t('settings.lid.mac.refused') }
    case 'users-own':
      return { kind: 'restored', text: t('settings.lid.mac.usersOwn') }
  }
}

/** Where the Mac sleep permission stands, as Settings knows it; allowed is null until read. */
export interface SleepSwitchState {
  mac: boolean
  allowed: boolean | null
  asking: boolean
}

/**
 * What is said under the row, and the label of the button that asks for the Mac sleep permission when
 * it is lacking. A keep-working choice without the permission says so even while no agent works, as it
 * would never hold.
 */
export function lidRowState(
  status: LidStatus,
  settings: Pick<Settings, 'keepAwake' | 'lidClosed'>,
  sleepSwitch: SleepSwitchState
): { state: LidState | null; allow: string | null } {
  if (sleepSwitch.asking) {
    return { state: { kind: 'asking', text: t('settings.lid.mac.allowOnce') }, allow: null }
  }
  const lacking =
    sleepSwitch.mac &&
    sleepSwitch.allowed === false &&
    settings.keepAwake !== 'off' &&
    settings.lidClosed !== 'sleep' &&
    (status.state === 'untouched' || status.state === 'sleep-on')
  const shown: LidStatus = lacking ? { state: 'needs-permission' } : status
  return { state: lidState(shown, settings), allow: allowLabel(shown) }
}

function allowLabel(status: LidStatus): string | null {
  if (status.state === 'needs-permission') return t('settings.lid.mac.allow')
  if (status.state === 'sudo-refused') return t('settings.lid.mac.allowAgain')
  return null
}

/** The part of the orchestrator's summary line that says the lid is held. */
export function lidSummary(status: LidStatus): string | null {
  return status.state === 'holding' || status.state === 'sleep-off'
    ? t('settings.lid.summary', { where: whereOf(status.sources) })
    : null
}

export function lidNoticeText(putBack: LidPutBack): string {
  return putBack.state === 'restored'
    ? t('settings.lid.notice', { setting: settingOf(putBack.original, BOTH) })
    : t('settings.lid.mac.notice')
}

const BOTH: readonly PowerSource[] = ['ac', 'dc']

function whereOf(sources: readonly PowerSource[]): string {
  const ac = sources.includes('ac')
  const dc = sources.includes('dc')
  return t(`settings.lid.where.${ac && dc ? 'both' : ac ? 'ac' : 'dc'}`)
}

function settingOf(original: LidValues, sources: readonly PowerSource[]): string {
  const ac = actionName(original.ac)
  const dc = actionName(original.dc)
  if (!sources.includes('dc')) return ac
  if (!sources.includes('ac')) return dc
  return ac === dc ? ac : t('settings.lid.split', { ac, dc })
}

function actionName(index: number): string {
  const action = ACTIONS[index]
  return action ? t(`settings.lid.action.${action}`) : t('settings.lid.action.other', { index })
}
