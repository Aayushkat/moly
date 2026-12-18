import type { ReactNode } from 'react'

export function BoardPage(props: {
  action?: ReactNode
  lead?: string
  children: ReactNode
}): React.JSX.Element {
  return (
    <div className="max-w-[880px] pt-5 pr-5 pb-24 pl-6">
      {props.lead && (
        <header className="mb-2 flex min-h-7 items-center gap-2">
          <p className="min-w-0 flex-1 text-xs text-muted">{props.lead}</p>
          {props.action}
        </header>
      )}
      {props.children}
    </div>
  )
}

export function BoardSection(props: {
  title: string
  count?: number | string
  action?: ReactNode
  children: ReactNode
}): React.JSX.Element {
  return (
    <section aria-label={props.title} className="mt-7 first-of-type:mt-0">
      <header className="mb-1.5 flex h-7 items-center gap-2">
        <h3 className="text-xs font-semibold text-fg-2">{props.title}</h3>
        <span className="num text-[11px] text-muted">{props.count || ''}</span>
        {props.action && <span className="ml-auto flex items-center gap-1.5">{props.action}</span>}
      </header>
      {props.children}
    </section>
  )
}
