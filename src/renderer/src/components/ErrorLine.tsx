import { CircleAlert } from 'lucide-react'

export function ErrorLine({ children }: { children: string }): React.JSX.Element {
  return (
    <p role="alert" className="flex items-start gap-1.5 text-xs font-medium">
      <CircleAlert aria-hidden="true" className="mt-0.5 size-[13px] shrink-0" />
      {children}
    </p>
  )
}
