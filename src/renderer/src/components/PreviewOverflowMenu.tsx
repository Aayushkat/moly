import { Check, Ellipsis, AppWindow, ExternalLink, Maximize2 } from 'lucide-react'
import type { PreviewState } from '../../../shared/types'
import { t } from '../strings/t'
import type { ToolbarItem } from '../preview-fold'
import { DEVICE_ICONS, NAVIGATION, PRESETS, SCHEMES } from '../preview-options'
import { usePopover } from '../hooks'
import { useMoly } from '../store'

export function PreviewOverflowMenu({
  hidden,
  preview,
  full,
  dockOpen,
  frontendDisabled,
  popover,
  act,
  toggleFrontend,
  toggleFull
}: {
  hidden: readonly ToolbarItem[]
  preview: PreviewState
  full: boolean
  dockOpen: boolean
  frontendDisabled: boolean
  popover: ReturnType<typeof usePopover<HTMLDivElement>>
  act: (action: Promise<unknown>) => void
  toggleFrontend: () => void
  toggleFull: () => void
}): React.JSX.Element {
  const { open, setOpen, ref } = popover
  const scheme = useMoly((store) => store.schemes[preview.sessionId]?.scheme ?? null)
  const mark = (checked: boolean): React.JSX.Element =>
    checked ? <Check className="lucide size-3.5 ml-auto" /> : <span className="ml-auto size-3.5" />
  const navigation = NAVIGATION.filter(([action]) => hidden.includes(action))
  const label = (text: string): React.JSX.Element => (
    <p className="px-2 pt-1 pb-0.5 text-[11px] font-semibold text-muted">{text}</p>
  )
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        className="icon-btn"
        aria-label={t('preview.moreActions')}
        title={t('preview.moreActions')}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Ellipsis className="lucide size-3.5" />
      </button>
      {open && (
        <div
          role="menu"
          className="pop top-full right-0 mt-1 w-52 text-[13px] leading-[18px] text-fg"
          onClick={() => setOpen(false)}
        >
          {navigation.map(([action, Icon]) => (
            <button
              key={action}
              type="button"
              role="menuitem"
              className="menu-item"
              onClick={() => act(window.moly.previewHistory(preview.sessionId, action))}
            >
              <Icon className="lucide size-3.5" />
              {t(`preview.${action}`)}
            </button>
          ))}
          {navigation.length > 0 && <div role="separator" className="my-1 border-t border-line" />}
          {hidden.includes('devices') && (
            <div role="group" aria-label={t('preview.devices')}>
              {label(t('preview.devices'))}
              {PRESETS.map((preset) => {
                const device = preset === 'desktop' ? null : preset
                const Icon = DEVICE_ICONS[preset]
                return (
                  <button
                    key={preset}
                    type="button"
                    role="menuitemradio"
                    aria-checked={preview.device === device}
                    className="menu-item"
                    onClick={() => act(window.moly.setPreviewDevice(preview.sessionId, device))}
                  >
                    <Icon className="lucide size-3.5" />
                    {t(`preview.${preset}`)}
                    {mark(preview.device === device)}
                  </button>
                )
              })}
            </div>
          )}
          {hidden.includes('scheme') && (
            <div role="group" aria-label={t('preview.scheme')}>
              {label(t('preview.scheme'))}
              {SCHEMES.map(([name, choice, Icon]) => (
                <button
                  key={name}
                  type="button"
                  role="menuitemradio"
                  aria-checked={scheme === choice}
                  className="menu-item"
                  onClick={() => act(window.moly.setPreviewColorScheme(preview.sessionId, choice))}
                >
                  <Icon className="lucide size-3.5" />
                  {t(`preview.scheme${name}`)}
                  {mark(scheme === choice)}
                </button>
              ))}
            </div>
          )}
          {hidden.includes('scheme') && (
            <div role="separator" className="my-1 border-t border-line" />
          )}
          {hidden.includes('frontend') && (
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={dockOpen}
              className="menu-item"
              disabled={frontendDisabled}
              onClick={toggleFrontend}
            >
              {t('frontend.toggle')}
              {mark(dockOpen)}
            </button>
          )}
          {hidden.includes('separate') && (
            <button
              type="button"
              role="menuitem"
              className="menu-item"
              disabled={preview.placement === 'window'}
              onClick={() => act(window.moly.detachPreview(preview.sessionId))}
            >
              <AppWindow className="lucide size-3.5" />
              {t('preview.separate')}
            </button>
          )}
          {hidden.includes('openInBrowser') && (
            <button
              type="button"
              role="menuitem"
              className="menu-item"
              onClick={() => act(window.moly.openPreviewInBrowser(preview.sessionId))}
            >
              <ExternalLink className="lucide size-3.5" />
              {t('preview.openInBrowser')}
            </button>
          )}
          {hidden.includes('full') && (
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={full}
              className="menu-item"
              onClick={toggleFull}
            >
              <Maximize2 className="lucide size-3.5" />
              {t('preview.full')}
              {mark(full)}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
