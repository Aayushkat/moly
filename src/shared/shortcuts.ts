import { en } from '../renderer/src/strings/en'
import { t } from '../renderer/src/strings/t'
import type { Platform } from './platform'

export type SpaceShortcut = `space${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9}`
export const SPACE_SHORTCUTS = Array.from(
  { length: 9 },
  (_, index) => `space${index + 1}` as SpaceShortcut
)

const MOD: Record<Platform, string> = { mac: 'Meta', windows: 'Control' }

export function modBinding(platform: Platform, key: string): string {
  return `${MOD[platform]}+${key}`
}

export type ShortcutAction =
  | SpaceShortcut
  | 'chatTextIncrease'
  | 'chatTextDecrease'
  | 'chatTextReset'
  | 'board'
  | 'palette'
  | 'find'
  | 'sidebar'
  | 'background'
  | 'back'
  | 'sessionSwitch'
export const isSpaceAction = (action: ShortcutAction): action is SpaceShortcut =>
  SPACE_SHORTCUTS.includes(action as SpaceShortcut)

export type Shortcuts = Record<ShortcutAction, string>

function defaultBindings(platform: Platform): Shortcuts {
  const mod = (key: string): string => modBinding(platform, key)
  return {
    ...(Object.fromEntries(
      SPACE_SHORTCUTS.map((action, index) => [action, mod(String(index + 1))])
    ) as Record<SpaceShortcut, string>),
    chatTextIncrease: mod('+'),
    chatTextDecrease: mod('-'),
    // Ctrl+Alt on Windows is what AltGr reports.
    chatTextReset: platform === 'mac' ? 'Meta+Alt+0' : 'Alt+0',
    board: mod('0'),
    palette: mod('k'),
    find: mod('f'),
    sidebar: mod('\\'),
    background: 'Alt+b',
    back: mod('['),
    sessionSwitch: 'Control+tab'
  }
}

const DEFAULT_BINDINGS: Record<Platform, Shortcuts> = {
  mac: defaultBindings('mac'),
  windows: defaultBindings('windows')
}
export const SHORTCUT_ACTIONS = Object.keys(DEFAULT_BINDINGS.mac) as ShortcutAction[]

export function defaultShortcuts(platform: Platform): Shortcuts {
  return { ...DEFAULT_BINDINGS[platform] }
}

interface KeyInput {
  key: string
  code?: string
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
}

const MODIFIERS = /^(?:Meta\+)?(?:Control\+)?(?:Alt\+)?(?:Shift\+)?/

const NAMED_KEYS =
  /^(?:arrow(?:left|right|up|down)|escape|enter|tab|backspace|delete|home|end|pageup|pagedown|space|f(?:[1-9]|1[0-9]|2[0-4]))$/

function validKey(key: string): boolean {
  return key === key.toLowerCase() && (/^[!-~]$/.test(key) || NAMED_KEYS.test(key))
}

/** Ctrl+Alt on Windows is what AltGr reports, so the press types a character rather than a shortcut. */
export function typesCharacter(
  event: Pick<KeyInput, 'ctrlKey' | 'altKey'>,
  platform: Platform
): boolean {
  return platform === 'windows' && event.ctrlKey && event.altKey
}

/** Whether the platform modifier (Command on macOS, Ctrl on Windows) is held. */
export function modHeld(
  event: Pick<KeyInput, 'metaKey' | 'ctrlKey' | 'altKey'>,
  platform: Platform
): boolean {
  return platform === 'mac'
    ? event.metaKey
    : event.ctrlKey && !event.metaKey && !typesCharacter(event, platform)
}

export function shortcutFromKey(event: KeyInput, platform: Platform): string | null {
  if (typesCharacter(event, platform)) return null
  // The system owns the Windows key, so no press that holds it is a shortcut.
  if (platform === 'windows' && event.metaKey) return null
  if (!event.metaKey && !event.ctrlKey && !event.altKey) return null
  let key = event.key === ' ' ? 'space' : event.key.toLowerCase()
  if (event.altKey && event.code?.startsWith('Key')) key = event.code.slice(3).toLowerCase()
  if (event.altKey && event.code?.startsWith('Digit')) key = event.code.slice(5)
  if (key === '=') key = '+'
  if (!validKey(key)) return null
  return [
    event.metaKey && 'Meta',
    event.ctrlKey && 'Control',
    event.altKey && 'Alt',
    event.shiftKey && key !== '+' && 'Shift',
    key
  ]
    .filter(Boolean)
    .join('+')
}

function splitBinding(binding: string): { modifiers: string; key: string } {
  const key = binding.replace(MODIFIERS, '')
  return { modifiers: binding.slice(0, -key.length), key }
}

type Modifier = 'Meta' | 'Control' | 'Alt' | 'Shift'

const MAC_GLYPHS: Record<Modifier, string> = { Meta: '⌘', Control: '⌃', Alt: '⌥', Shift: '⇧' }

function keyLabel(key: string): string {
  return Object.hasOwn(en.shortcuts.keys, key)
    ? t(`shortcuts.keys.${key as keyof typeof en.shortcuts.keys}`)
    : key.toUpperCase()
}

export function shortcutLabel(binding: string, platform: Platform): string {
  const { modifiers, key } = splitBinding(binding)
  const held = modifiers.split('+').filter(Boolean) as Modifier[]
  if (platform === 'mac') return held.map((name) => MAC_GLYPHS[name]).join('') + keyLabel(key)
  // A Windows binding never holds Meta: validBinding refuses it and shortcutFromKey never makes one.
  const words = held.filter((name): name is Exclude<Modifier, 'Meta'> => name !== 'Meta')
  return [
    ...words.map((name) =>
      t(`shortcuts.modifiers.${name.toLowerCase() as Lowercase<typeof name>}`)
    ),
    keyLabel(key)
  ].join('+')
}

// Kept in step with appMenuTemplate for each system, including the accelerators its roles bring.
const MENU_SHORTCUTS: Record<Platform, string[]> = {
  mac: [
    'Meta+,',
    'Meta+w',
    'Meta+q',
    'Meta+h',
    'Meta+Alt+h',
    'Meta+m',
    'Meta+Alt+m',
    'Meta+z',
    'Meta+Shift+z',
    'Meta+x',
    'Meta+c',
    'Meta+v',
    'Meta+Shift+v',
    'Meta+a',
    'Meta+r',
    'Meta+Shift+r',
    'Meta+Alt+i',
    'Meta+Control+f',
    'Meta+Shift+w'
  ],
  windows: [
    'Control+,',
    'Control+w',
    'Control+Shift+w',
    'Control+q',
    'Control+z',
    'Control+y',
    'Control+Shift+z',
    'Control+x',
    'Control+c',
    'Control+v',
    'Control+a',
    'Control+r',
    'Control+Shift+r',
    'Control+Shift+i',
    'Alt+f4'
  ]
}

// The session switcher also owns its binding with Shift added, which moves back through the list.
export function sessionSwitchBack(binding: string): string {
  const { modifiers, key } = splitBinding(binding)
  return `${modifiers}Shift+${key}`
}

export function sessionSwitchStep(binding: string, pressed: string | null): 1 | -1 | null {
  if (pressed === binding) return 1
  return pressed === sessionSwitchBack(binding) ? -1 : null
}

// The switcher stays open while every modifier of its binding is held; Shift only picks the direction.
export function modifiersHeld(
  binding: string,
  event: Pick<KeyInput, 'metaKey' | 'ctrlKey' | 'altKey'>
): boolean {
  const { modifiers } = splitBinding(binding)
  return (
    (event.metaKey || !modifiers.includes('Meta+')) &&
    (event.ctrlKey || !modifiers.includes('Control+')) &&
    (event.altKey || !modifiers.includes('Alt+'))
  )
}

function claims(action: ShortcutAction, binding: string): string[] {
  return action === 'sessionSwitch' ? [binding, sessionSwitchBack(binding)] : [binding]
}

export function keepsShiftReserved(action: ShortcutAction, binding: string): boolean {
  return action !== 'sessionSwitch' || !binding.includes('Shift+')
}

export function shortcutConflict(
  bindings: Shortcuts,
  action: ShortcutAction,
  binding: string,
  spaceCount: number,
  platform: Platform
): ShortcutAction | 'nativeMenu' | undefined {
  const wanted = claims(action, binding)
  if (wanted.some((claim) => MENU_SHORTCUTS[platform].includes(claim))) return 'nativeMenu'
  return SHORTCUT_ACTIONS.find(
    (key) =>
      key !== action &&
      SPACE_SHORTCUTS.indexOf(key as SpaceShortcut) < spaceCount &&
      claims(key, bindings[key]).some((claim) => wanted.includes(claim))
  )
}

// A Windows binding never holds the Windows key or Ctrl+Alt, so a state file copied from a Mac
// falls back to the Windows defaults instead of keeping bindings no key press can produce.
function validBinding(
  action: ShortcutAction,
  binding: unknown,
  platform: Platform
): binding is string {
  return (
    typeof binding === 'string' &&
    !(
      platform === 'windows' &&
      (binding.startsWith('Meta+') || binding.includes('Control+Alt+'))
    ) &&
    keepsShiftReserved(action, binding) &&
    !claims(action, binding).some((claim) => MENU_SHORTCUTS[platform].includes(claim)) &&
    !binding.endsWith('+=') &&
    !binding.endsWith('Shift++') &&
    validKey(binding.replace(MODIFIERS, '')) &&
    /^(Meta|Control|Alt)\+/.test(binding)
  )
}

function claimed(bindings: Shortcuts): string[] {
  return SHORTCUT_ACTIONS.flatMap((action) => claims(action, bindings[action]))
}

export function validShortcuts(value: unknown, platform: Platform): value is Shortcuts {
  if (typeof value !== 'object' || value === null) return false
  if (Object.keys(value).length !== SHORTCUT_ACTIONS.length) return false
  const all: string[] = []
  for (const action of SHORTCUT_ACTIONS) {
    const binding: unknown = Reflect.get(value, action)
    if (!Object.hasOwn(value, action) || !validBinding(action, binding, platform)) return false
    all.push(...claims(action, binding))
  }
  return new Set(all).size === all.length
}

export function normalizeShortcuts(value: unknown, platform: Platform): Shortcuts {
  const defaults = DEFAULT_BINDINGS[platform]
  const bindings = { ...defaults }
  if (typeof value !== 'object' || value === null) return bindings
  for (const action of SHORTCUT_ACTIONS) {
    const binding: unknown = Reflect.get(value, action)
    if (validBinding(action, binding, platform)) bindings[action] = binding
  }
  let conflicts: ShortcutAction[]
  do {
    const all = claimed(bindings)
    conflicts = SHORTCUT_ACTIONS.filter(
      (action) =>
        bindings[action] !== defaults[action] &&
        claims(action, bindings[action]).some(
          (claim) => all.indexOf(claim) !== all.lastIndexOf(claim)
        )
    )
    for (const action of conflicts) bindings[action] = defaults[action]
  } while (conflicts.length > 0)
  return bindings
}

export function spaceShortcut(shortcuts: Shortcuts, index: number): string | undefined {
  const action = SPACE_SHORTCUTS[index]
  return action ? shortcuts[action] : undefined
}
