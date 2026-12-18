import type { SVGProps } from 'react'

export function OrchestratorIcon({
  children,
  ...props
}: SVGProps<SVGSVGElement>): React.JSX.Element {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={children || props['aria-label'] ? undefined : true}
      {...props}
    >
      {children}
      <circle cx="12" cy="12" r="2.5" />
      <circle cx="12" cy="3.5" r="1.8" />
      <circle cx="19.36" cy="16.25" r="1.8" />
      <circle cx="4.64" cy="16.25" r="1.8" />
      <path d="M15.19 4.12A8.5 8.5 0 0 1 20.42 13.18M17.23 18.7A8.5 8.5 0 0 1 6.77 18.7M3.58 13.18A8.5 8.5 0 0 1 8.82 4.12" />
    </svg>
  )
}
