import { TriangleAlert } from 'lucide-react'

// Inline before a line of text that warns of a risk.
export function WarningGlyph(): React.JSX.Element {
  return (
    <TriangleAlert
      className="lucide mr-1 inline size-3 align-[-2px] text-st-wait"
      aria-hidden="true"
    />
  )
}
