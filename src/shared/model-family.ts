import type { Session } from './types'

export const MODEL_FAMILIES = ['fable', 'opus', 'sonnet', 'haiku'] as const
export type ModelFamily = (typeof MODEL_FAMILIES)[number]

// The limit history keeps a model's weekly window under this key.
export function modelWeekKey(family: ModelFamily): string {
  return `weekly:${family}`
}

// A family counts only as a whole word, and only when it is the one family named: `opusplan`
// and a text naming two families stay account-wide.
export function modelFamily(text: string | null | undefined): ModelFamily | null {
  const lower = text?.toLowerCase() ?? ''
  const named = MODEL_FAMILIES.filter((family) =>
    new RegExp(`(?<![a-z])${family}(?![a-z])`).test(lower)
  )
  return named.length === 1 ? named[0] : null
}

// A model the author chose decides alone: the display name follows it, so falling back to the
// name would give a mixed alias such as `opusplan` the family of its label. `default` names no
// model, so only then does the display name speak.
export function sessionModelFamily(
  session: Pick<Session, 'options' | 'modelName'>
): ModelFamily | null {
  const chosen = session.options['model']
  return chosen && chosen !== 'default' ? modelFamily(chosen) : modelFamily(session.modelName)
}
