import type { CompactMode } from '../../shared/types'

export type CompactPhase =
  | { step: 'handover'; mode: Exclude<CompactMode, 'native'> }
  | { step: 'native'; saved: boolean; fallback: boolean }

export interface CompactEvent {
  cancelled: boolean
  held: boolean
  failed: boolean
  complete: boolean
  longEnough: boolean
}

export type CompactAction = 'stop' | 'fallback' | 'save' | 'fresh' | 'continue' | 'fail' | 'finish'

export function compactAction(phase: CompactPhase, event: CompactEvent): CompactAction {
  if (event.held || (event.cancelled && !event.failed)) return 'stop'
  if (phase.step === 'native') {
    if (phase.saved) return 'continue'
    return event.failed ? 'fail' : 'finish'
  }
  if (event.failed || !event.complete || !event.longEnough) return 'fallback'
  return phase.mode === 'fresh' ? 'fresh' : 'save'
}
