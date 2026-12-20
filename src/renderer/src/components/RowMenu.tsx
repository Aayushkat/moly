import { Ellipsis } from 'lucide-react'
import { useEffect, type ReactNode, type RefObject } from 'react'
import { useAnchoredMenu } from '../hooks'

const MENU_WIDTH = 176

export function RowMenu({
  label,
  className,
  width = MENU_WIDTH,
  children,
  contextTarget,
  trigger: triggerContent,
  disabled = false
}: {
  label: string
  className: string
  width?: number
  children: ReactNode
  contextTarget?: RefObject<HTMLElement | null>
  // A labelled trigger that always shows, in place of the ellipsis shown on hover.
  trigger?: ReactNode
  disabled?: boolean
}): React.JSX.Element {
  // Some rows hide the button and open the menu only on right-click; the row anchors it then.
  const { open, setOpen, ref, trigger, menu, style } = useAnchoredMenu(width, contextTarget)
  useEffect(() => {
    const target = contextTarget?.current
    if (!target) return
    const openMenu = (event: MouseEvent): void => {
      event.preventDefault()
      setOpen(true)
    }
    target.addEventListener('contextmenu', openMenu)
    return () => target.removeEventListener('contextmenu', openMenu)
  }, [contextTarget, setOpen])
  return (
    <div ref={ref} className={`${className}${open ? ' z-10!' : ''}`}>
      {triggerContent ? (
        <button
          ref={trigger}
          type="button"
          className="btn"
          aria-haspopup="menu"
          aria-expanded={open}
          disabled={disabled}
          onClick={() => setOpen(!open)}
        >
          {triggerContent}
        </button>
      ) : (
        <button
          ref={trigger}
          type="button"
          className={`icon-btn sm ${open ? '' : 'opacity-0 group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 focus-visible:opacity-100'}`}
          aria-label={label}
          title={label}
          aria-expanded={open}
          disabled={disabled}
          onClick={() => setOpen(!open)}
        >
          <Ellipsis />
        </button>
      )}
      {open && (
        <div
          ref={menu}
          role="menu"
          aria-label={label}
          className="pop overflow-y-auto"
          style={style}
          onClick={() => {
            setOpen(false)
            if (trigger.current?.getClientRects().length) trigger.current.focus()
          }}
        >
          {children}
        </div>
      )}
    </div>
  )
}
