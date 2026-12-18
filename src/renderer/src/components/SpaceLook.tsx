import { SPACE_COLOR_INDICES, SPACE_ICONS } from '../../../shared/space-look'
import type { SpaceLookValue } from '../../../shared/space-look'
import { t } from '../strings/t'
import { SpaceMark } from './SpaceMark'

type PickerProps = {
  value: SpaceLookValue
  onChange: (patch: Partial<SpaceLookValue>) => void
  disabled?: boolean
}

// The chosen icon is framed and the chosen color ringed, so the choice never rests on color alone.
export function SpaceIconPicker({ value, onChange, disabled }: PickerProps): React.JSX.Element {
  return (
    <div role="group" aria-label={t('space.icon')} className="space-icon-picker">
      {SPACE_ICONS.map((icon) => (
        <button
          type="button"
          key={icon}
          disabled={disabled}
          aria-label={t(`space.icons.${icon}`)}
          aria-pressed={value.icon === icon}
          className="space-icon-option"
          onClick={() => onChange({ icon })}
        >
          <SpaceMark space={{ ...value, icon }} muted={value.icon !== icon} />
        </button>
      ))}
    </div>
  )
}

export function SpaceColorPicker({ value, onChange, disabled }: PickerProps): React.JSX.Element {
  return (
    <div role="group" aria-label={t('space.color')} className="space-color-picker">
      {SPACE_COLOR_INDICES.map((index) => (
        <button
          type="button"
          key={index}
          disabled={disabled}
          aria-label={t(`space.colors.${index}`)}
          aria-pressed={value.color === index}
          className="space-color-option"
          style={{ background: `var(--space-${index})` }}
          onClick={() => onChange({ color: index })}
        />
      ))}
    </div>
  )
}
