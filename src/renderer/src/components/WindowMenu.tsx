import { Menu } from 'lucide-react'
import { shortcutLabel } from '../../../shared/shortcuts'
import { useAbout, usePopover } from '../hooks'
import { openSettings, run } from '../store'
import { t } from '../strings/t'

export function WindowMenu(): React.JSX.Element {
  const { open, setOpen, ref } = usePopover<HTMLDivElement>()
  const about = useAbout()
  const label = t('menu.label')
  const row = (name: string, action: () => void, shortcut?: string): React.JSX.Element => (
    <button
      type="button"
      role="menuitem"
      className="menu-item"
      onClick={() => {
        setOpen(false)
        action()
      }}
    >
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {shortcut && <span className="flex-none text-[12px] text-muted">{shortcut}</span>}
    </button>
  )
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        className="icon-btn"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Menu />
      </button>
      {open && (
        <div role="menu" aria-label={label} className="pop top-full left-0 mt-1 w-[248px]">
          {row(t('settings.title'), () => openSettings(), shortcutLabel('Control+,', 'windows'))}
          {row(t('menu.whatsNew'), () => openSettings('changelog'))}
          {row(t('diagnostics.menu'), () =>
            run(window.moly.exportDiagnostics().then((path) => window.moly.showDiagnostics(path)))
          )}
          {row(t('quit.restart'), () => run(window.moly.softRestart()))}
          {about?.canGoBack &&
            row(t('orchestrator.update.install.goBack.menu'), () =>
              run(window.moly.goBackToPrevious())
            )}
          <div role="separator" className="mx-1 my-1 border-t border-line" />
          {row(t('menu.quit'), () => run(window.moly.quitApp()))}
        </div>
      )}
    </div>
  )
}
