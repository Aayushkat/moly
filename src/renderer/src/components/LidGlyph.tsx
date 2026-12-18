import { CircleAlert, CircleCheck, KeyRound, Laptop } from 'lucide-react'
import type { LidStateKind } from '../lid-view'

// Each state has its own shape, so none is told by colour alone.
export function LidGlyph({ kind }: { kind: LidStateKind }): React.JSX.Element {
  const className = 'lucide size-3.5 shrink-0'
  switch (kind) {
    case 'holding':
      return <Laptop className={`${className} text-accent-ink`} aria-hidden="true" />
    case 'restored':
      return <CircleCheck className={`${className} text-st-done`} aria-hidden="true" />
    case 'refused':
      return <CircleAlert className={`${className} text-st-error`} aria-hidden="true" />
    case 'asking':
      return <KeyRound className={`${className} text-muted`} aria-hidden="true" />
  }
}
