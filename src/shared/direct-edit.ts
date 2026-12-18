import type { ThemeToken, TokenCategory } from './theme'

export type EditProperty =
  | 'text'
  | 'color'
  | 'backgroundColor'
  | 'padding'
  | 'paddingX'
  | 'paddingY'
  | 'margin'
  | 'marginX'
  | 'marginY'
  | 'gap'
  | 'fontSize'
  | 'fontWeight'
  | 'borderWidth'
  | 'borderColor'
  | 'radius'
  | 'shadow'
// In the order the Inspector lists them.
export const STYLE_PROPERTIES = [
  'fontSize',
  'fontWeight',
  'color',
  'backgroundColor',
  'padding',
  'paddingX',
  'paddingY',
  'margin',
  'marginX',
  'marginY',
  'gap',
  'borderWidth',
  'borderColor',
  'radius',
  'shadow'
] as const satisfies readonly Exclude<EditProperty, 'text'>[]
export type StyleProperty = (typeof STYLE_PROPERTIES)[number]
export const PROPERTY_CATEGORIES: Readonly<Record<StyleProperty, TokenCategory>> = {
  fontSize: 'fontSize',
  fontWeight: 'fontWeight',
  color: 'color',
  backgroundColor: 'color',
  padding: 'spacing',
  paddingX: 'spacing',
  paddingY: 'spacing',
  margin: 'spacing',
  marginX: 'spacing',
  marginY: 'spacing',
  gap: 'spacing',
  borderWidth: 'borderWidth',
  borderColor: 'color',
  radius: 'radius',
  shadow: 'shadow'
}
export const MAX_EDIT_TEXT = 2_000
export type StyleEdit =
  { property: 'text'; text: string } | { property: StyleProperty; token: ThemeToken }
export interface EditTarget {
  file: string
  line: number
  tag: string
  classes: string[]
  text: string
  inlineStyle: string[]
  shared: { component: string; places: number } | 'unknown' | null
  producerCount: number
}
export type EditRefusal =
  | 'notFound'
  | 'ambiguous'
  | 'dynamic'
  | 'shared'
  | 'sharedUnknown'
  | 'notInTheme'
  | 'inlineOverride'
  | 'conflict'
// What the renderer sees of a plan; main keeps the rewritten file to itself.
export type EditPlan =
  | { ok: true; summary: string; producerCount: number }
  | { ok: false; reason: EditRefusal; message: string; instruction: string }
export interface Inspector {
  pinId: string
  tokens: Record<TokenCategory, ThemeToken[]>
  // Theme token names the element's classes set now.
  current: Partial<Record<EditProperty, string>>
  text: string | null
  unavailable: TokenCategory[]
  producerCount: number
}
// edit and plan are null once the preview is written or dropped; applied is the last write, which
// Undo restores.
export interface EditState {
  id: string
  pinId: string
  edit: StyleEdit | null
  plan: EditPlan | null
  applied: { file: string } | null
  notice: string | null
}
