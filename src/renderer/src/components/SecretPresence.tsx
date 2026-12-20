import { Check, CircleHelp, LoaderCircle, TriangleAlert, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { t } from '../strings/t'

const ICON = 'size-[13px] shrink-0'

export type PresenceStatus = 'set' | 'missing' | 'unreadable' | 'checking'

// Every state has a shape of its own beside its text, so none rests on colour alone.
export function Presence({
  icon: Icon,
  strong,
  spin,
  children
}: {
  icon: LucideIcon
  strong?: boolean
  spin?: boolean
  children: ReactNode
}): React.JSX.Element {
  return (
    <span
      className={`inline-flex items-center gap-1 ${strong ? 'font-medium text-fg-2' : 'text-muted'}`}
    >
      <Icon aria-hidden="true" className={`${ICON} ${spin ? 'animate-spin' : ''}`} />
      {children}
    </span>
  )
}

export function Warning({ children }: { children: ReactNode }): React.JSX.Element {
  return (
    <Presence icon={TriangleAlert} strong>
      {children}
    </Presence>
  )
}

export function StatusPresence({ status }: { status: PresenceStatus }): React.JSX.Element {
  switch (status) {
    case 'set':
      return <Presence icon={Check}>{t('mcp.inKeychain')}</Presence>
    case 'missing':
      return <Warning>{t('mcp.secretMissing')}</Warning>
    case 'unreadable':
      return (
        <Presence icon={CircleHelp} strong>
          {t('mcp.unread')}
        </Presence>
      )
    case 'checking':
      return (
        <Presence icon={LoaderCircle} spin>
          {t('mcp.checking')}
        </Presence>
      )
  }
}

// stored is null until Keychain has been read; readFailed says that read will not come.
export function SecretPresence({
  stored,
  readFailed
}: {
  stored: boolean | null
  readFailed: boolean
}): React.JSX.Element {
  if (stored !== null) return <StatusPresence status={stored ? 'set' : 'missing'} />
  return <StatusPresence status={readFailed ? 'unreadable' : 'checking'} />
}
