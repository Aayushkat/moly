import { MessagePrimitive } from '@assistant-ui/react'
import { ChevronRight } from 'lucide-react'
import { useLayoutEffect, useRef, type RefObject } from 'react'
import { t } from '../strings/t'

// Opening or closing a block keeps its bar where it was on screen.
export function FoldBar({
  label,
  open,
  viewportRef,
  onToggle
}: {
  label: string
  open: boolean
  viewportRef: RefObject<HTMLDivElement | null>
  onToggle: () => void
}): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const anchorTop = useRef<number | undefined>(undefined)
  useLayoutEffect(() => {
    const top = ref.current?.getBoundingClientRect().top
    if (viewportRef.current && anchorTop.current !== undefined && top !== undefined)
      viewportRef.current.scrollTop += top - anchorTop.current
    anchorTop.current = undefined
  }, [open, viewportRef])
  return (
    <MessagePrimitive.Root>
      <div ref={ref} className="fold-bar">
        <button
          type="button"
          aria-expanded={open}
          className="fold-toggle"
          onClick={() => {
            anchorTop.current = ref.current?.getBoundingClientRect().top
            onToggle()
          }}
        >
          <ChevronRight className={`lucide size-3.5 flex-none ${open ? 'rotate-90' : ''}`} />
          <span className="truncate">{label}</span>
          {open && <span className="link ml-auto flex-none">{t('chat.fold.fold')}</span>}
        </button>
      </div>
    </MessagePrimitive.Root>
  )
}
