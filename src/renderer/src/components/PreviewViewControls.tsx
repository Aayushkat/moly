import type { PreviewState } from '../../../shared/types'
import { DEVICE_ICONS, PRESETS, SCHEMES } from '../preview-options'
import type { ToolbarItem } from '../preview-fold'
import { useMoly } from '../store'
import { t } from '../strings/t'

export function PreviewViewControls({
  preview,
  hidden,
  act
}: {
  preview: PreviewState
  hidden: readonly ToolbarItem[]
  act: (action: Promise<unknown>) => void
}): React.JSX.Element | null {
  const scheme = useMoly((store) => store.schemes[preview.sessionId])
  if (hidden.includes('devices')) return null
  return (
    <div className="flex items-center gap-1">
      {!hidden.includes('devices') && (
        <div className="seg icons" role="group" aria-label={t('preview.devices')}>
          {PRESETS.map((preset) => {
            const device = preset === 'desktop' ? null : preset
            const Icon = DEVICE_ICONS[preset]
            return (
              <button
                key={preset}
                type="button"
                aria-label={t(`preview.${preset}`)}
                title={t(`preview.${preset}`)}
                aria-pressed={preview.device === device}
                onClick={() => act(window.moly.setPreviewDevice(preview.sessionId, device))}
              >
                <Icon className="lucide size-3.5" />
              </button>
            )
          })}
        </div>
      )}
      {!hidden.includes('scheme') && (
        <div
          className="seg icons"
          role="group"
          aria-label={t('preview.scheme')}
          title={t('preview.schemeHint')}
        >
          {SCHEMES.map(([label, choice, Icon]) => (
            <button
              key={label}
              type="button"
              aria-label={t(`preview.scheme${label}`)}
              title={t(`preview.scheme${label}`)}
              aria-pressed={(scheme?.scheme ?? null) === choice}
              onClick={() => act(window.moly.setPreviewColorScheme(preview.sessionId, choice))}
            >
              <Icon className="lucide size-3.5" />
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
