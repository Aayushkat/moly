import { WarningGlyph } from './WarningGlyph'

export function FlowWarning({ text }: { text: string | null }): React.JSX.Element | null {
  if (text === null) return null
  return (
    <p role="status" className="text-xs text-st-wait-ink">
      <WarningGlyph />
      {text}
    </p>
  )
}
