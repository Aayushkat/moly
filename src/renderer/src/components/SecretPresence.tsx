import { Check, TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { t } from '../strings/t'

const ICON = 'size-[13px] shrink-0'

// The warning shape goes with the text so a missing state never rests on colour alone.
export function Warning({ children }: { children: ReactNode }): React.JSX.Element {
  return (
    <span className="inline-flex items-center gap-1 font-medium text-fg-2">
      <TriangleAlert aria-hidden="true" className={ICON} />
      {children}
    </span>
  )
}

// stored is null until Keychain has been read; readFailed says that read will not come.
export function SecretPresence({
  stored,
  readFailed
}: {
  stored: boolean | null
  readFailed: boolean
}): React.JSX.Element {
  if (stored === true)
    return (
      <span className="inline-flex items-center gap-1 text-muted">
        <Check aria-hidden="true" className={ICON} />
        {t('mcp.inKeychain')}
      </span>
    )
  if (stored === false) return <Warning>{t('mcp.secretMissing')}</Warning>
  if (readFailed) return <Warning>{t('mcp.unread')}</Warning>
  return <span className="text-muted">{t('mcp.checking')}</span>
}
