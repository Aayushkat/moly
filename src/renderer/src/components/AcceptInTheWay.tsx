import { TriangleAlert } from 'lucide-react'
import type { Acceptance } from '../hooks'
import { t } from '../strings/t'

export function FilesInTheWayChoice({
  acceptance,
  className
}: {
  acceptance: Acceptance
  className: string
}): React.JSX.Element | null {
  const { inTheWay, accepting, accept, cancel } = acceptance
  if (!inTheWay) return null
  return (
    <div className={className}>
      <p role="alert" className="flex items-start gap-1.5">
        <TriangleAlert aria-hidden="true" className="lucide mt-px size-3.5 shrink-0 text-st-wait" />
        {t('orchestrator.inTheWay.line', { title: inTheWay.title })}
      </p>
      <ul
        aria-label={t('orchestrator.inTheWay.files')}
        className="max-h-24 overflow-y-auto pl-5 font-mono text-muted"
      >
        {inTheWay.files.map((file) => (
          <li key={file} className="truncate" title={file}>
            {file}
          </li>
        ))}
      </ul>
      <div className="mt-1.5 flex gap-1.5 pl-5">
        <button
          type="button"
          className="btn btn-primary"
          title={t('orchestrator.inTheWay.setAsideTitle')}
          disabled={accepting}
          onClick={() => accept(inTheWay.taskId)}
        >
          {t('orchestrator.inTheWay.setAside')}
        </button>
        <button type="button" className="btn" disabled={accepting} onClick={cancel}>
          {t('orchestrator.inTheWay.cancel')}
        </button>
      </div>
    </div>
  )
}
