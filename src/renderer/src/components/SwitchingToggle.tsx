import { run, useMoly } from '../store'
import { t } from '../strings/t'
import { Row } from './SettingRows'

export function SwitchingToggle({
  sessionId,
  variant,
  field = 'autoContinueAtReset'
}: {
  sessionId?: string
  variant?: 'row' | 'menu'
  field?: 'autoContinueAtReset' | 'autoSwitchSameVendor'
}): React.JSX.Element | null {
  const switching = useMoly((store) => store.state?.settings.switching)
  if (!switching) return null
  const label = t(field === 'autoContinueAtReset' ? 'limits.autoContinue' : 'switching.automatic')
  const button = (
    <button
      type="button"
      role="switch"
      className="toggle"
      aria-label={label}
      aria-checked={switching[field]}
      onClick={() =>
        run(
          window.moly.updateSettings({
            switching: { [field]: !switching[field] }
          }),
          sessionId
        )
      }
    />
  )
  if (variant === 'menu')
    return (
      <label className="flex items-center justify-between gap-2.5 rounded px-2 py-1.5 text-xs">
        <span>{label}</span>
        {button}
      </label>
    )
  return variant === 'row' ? (
    <Row name={label}>{button}</Row>
  ) : (
    <label className="flex items-center gap-2 text-xs">
      {button}
      {label}
    </label>
  )
}
