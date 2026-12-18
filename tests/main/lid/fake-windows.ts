import type { Powercfg } from '../../../src/main/lid/powercfg'
import type { LidValues, PowerSource } from '../../../src/shared/types'

export const BALANCED = '381b4222-f694-41f0-9685-ff5bb260df2e'
export const HIGH = '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c'
export const SLEEP = 1
export const HIBERNATE = 2

const LABELS = {
  en: {
    scheme: 'Power Scheme GUID',
    possible: 'Possible Setting Index',
    ac: 'Current AC Power Setting Index',
    dc: 'Current DC Power Setting Index'
  },
  ru: {
    scheme: 'GUID схемы питания',
    possible: 'Возможный индекс параметра',
    ac: 'Текущий индекс параметра питания от сети',
    dc: 'Текущий индекс параметра питания от батареи'
  }
}

const hex = (value: number): string => `0x${value.toString(16).padStart(8, '0')}`

/** Windows' powercfg as far as the lid action goes; `locked` sources keep their value and still exit 0. */
export function fakeWindows(o: { language?: 'en' | 'ru'; locked?: PowerSource[] } = {}): {
  run: Powercfg
  schemes: Map<string, LidValues>
  calls: string[][]
  active: { scheme: string }
} {
  const label = LABELS[o.language ?? 'en']
  const schemes = new Map<string, LidValues>([
    [BALANCED, { ac: SLEEP, dc: SLEEP }],
    [HIGH, { ac: HIBERNATE, dc: SLEEP }]
  ])
  const active = { scheme: BALANCED }
  const calls: string[][] = []
  const values = (scheme: string | undefined): LidValues => {
    const found = scheme === undefined ? undefined : schemes.get(scheme)
    if (!found) throw new Error('powercfg exited with 1')
    return found
  }
  const run: Powercfg = (args) => {
    calls.push([...args])
    const [command, scheme, , , value] = args
    switch (command) {
      case '/getactivescheme':
        return `${label.scheme}: ${active.scheme}  (0x00000005 plan)\r\n`
      case '/list':
        return [...schemes.keys()].map((guid) => `${label.scheme}: ${guid}  (plan)`).join('\r\n')
      case '/q': {
        const current = values(scheme)
        return [
          `${label.scheme}: ${scheme}`,
          `      ${label.possible}: 000`,
          `      ${label.possible}: 001`,
          `    ${label.ac}: ${hex(current.ac)}`,
          `    ${label.dc}: ${hex(current.dc)}`,
          ''
        ].join('\r\n')
      }
      case '/setacvalueindex':
      case '/setdcvalueindex': {
        const source = command === '/setacvalueindex' ? 'ac' : 'dc'
        if (!o.locked?.includes(source)) values(scheme)[source] = Number(value)
        return ''
      }
      case '/setactive':
        values(scheme)
        active.scheme = String(scheme)
        return ''
      default:
        throw new Error(`unexpected powercfg ${args.join(' ')}`)
    }
  }
  return { run, schemes, calls, active }
}
