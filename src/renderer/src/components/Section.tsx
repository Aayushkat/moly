import type { ReactNode, Ref } from 'react'

export function Section({
  ref,
  title,
  lead,
  action,
  children
}: {
  ref?: Ref<HTMLElement>
  title: string
  lead?: string
  action?: ReactNode
  children: ReactNode
}): React.JSX.Element {
  return (
    <section
      ref={ref}
      className="grid justify-items-start gap-2.5 border-t border-line pt-4 pb-5 first-of-type:border-t-0 first-of-type:pt-1"
    >
      <div className="flex w-full items-center justify-between gap-3">
        <h2 className="text-xs leading-[18px] font-semibold text-fg-2">{title}</h2>
        {action}
      </div>
      {lead && <p className="max-w-[600px] text-xs leading-[18px] text-muted">{lead}</p>}
      {children}
    </section>
  )
}
