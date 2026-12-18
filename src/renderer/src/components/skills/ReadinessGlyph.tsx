import { Circle, CircleCheck, SquareX, TriangleAlert, type LucideIcon } from 'lucide-react'
import type { Readiness } from '../../readiness'

// Each state has its own shape, so it reads without colour.
const LOOKS: Record<Readiness['kind'], { Icon: LucideIcon; tone: string }> = {
  ready: { Icon: CircleCheck, tone: 'text-st-done' },
  off: { Icon: TriangleAlert, tone: 'text-st-wait' },
  missing: { Icon: SquareX, tone: 'text-st-error' },
  none: { Icon: Circle, tone: 'text-muted' }
}

export function ReadinessGlyph({ readiness }: { readiness: Readiness }): React.JSX.Element {
  const { Icon, tone } = LOOKS[readiness.kind]
  return (
    <Icon
      aria-hidden="true"
      data-readiness={readiness.kind}
      className={`lucide size-3.5 shrink-0 ${tone}`}
    />
  )
}
