import type { Readiness } from './readiness'

export interface Choice<T> {
  value: T
  label: string
  line: string | null
  disabled?: boolean
  warning?: boolean
  readiness?: Readiness
  tag?: string
}
