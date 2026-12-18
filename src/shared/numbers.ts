export function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

export const MAX_ADOPT_MB = 50
export const MAX_ADOPT_BYTES = MAX_ADOPT_MB * 1_000_000
