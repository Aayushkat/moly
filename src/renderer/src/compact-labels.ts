import type { CompactMode } from '../../shared/types'
import type { StringKey } from './strings/t'

export const COMPACT_LABELS = {
  smart: 'header.compact',
  fresh: 'compact.fresh',
  native: 'compact.native'
} as const satisfies Record<CompactMode, StringKey>
