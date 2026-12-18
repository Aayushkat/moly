import type { ComponentProps } from 'react'

function cn(...parts: (string | undefined)[]): string {
  return parts.filter(Boolean).join(' ')
}

export function Button(props: ComponentProps<'button'>): React.JSX.Element {
  return <button {...props} className={cn('px-3 py-1', props.className)} />
}
