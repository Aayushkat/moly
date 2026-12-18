import { useState } from 'react'

export function HoverMenu(): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <div>
      <div data-testid="css-trigger" className="group">
        CSS menu
        <div data-testid="css-menu" className="hidden group-hover:block">
          CSS item
        </div>
      </div>
      <div
        data-testid="js-trigger"
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
      >
        JS menu
        {open && <div data-testid="js-menu">JS item</div>}
      </div>
    </div>
  )
}
