export const SPACE_SWITCH_MS = 200

export function spaceSwitchTransition(property: string): string {
  return `${property} ${SPACE_SWITCH_MS}ms var(--ease)`
}
