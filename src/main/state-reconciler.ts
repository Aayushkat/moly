import type { AppState } from '../shared/types'
import { limitTargets } from './limits/limit-service'

const limitKey = (state: AppState): string =>
  JSON.stringify([limitTargets(state), state.aiAccounts.map((a) => a.startWindow)])

export function stateReconciler(
  initial: AppState,
  o: {
    limits: { start: () => void }
    shuttingDown: () => boolean
  }
): (state: AppState) => void {
  let limits = limitKey(initial)
  return (state) => {
    if (o.shuttingDown()) return
    const nextLimits = limitKey(state)
    if (nextLimits !== limits) {
      limits = nextLimits
      o.limits.start()
    }
  }
}
