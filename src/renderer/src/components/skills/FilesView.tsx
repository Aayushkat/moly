import { File } from 'lucide-react'
import { t } from '../../strings/t'
import { ErrorBanner } from '../ErrorBanner'
import { useLoaded } from './hooks'

export function FilesView({
  name,
  busy,
  openEditor
}: {
  name: string
  busy: boolean
  openEditor: () => void
}): React.JSX.Element {
  const { value, error, reload } = useLoaded(
    () => window.moly.readSkillFiles(name),
    [name],
    'skills.filesFailed'
  )
  return (
    <>
      {error && <ErrorBanner message={error} onRetry={reload} />}
      {!value && !error && <p role="status">{t('skills.loading')}</p>}
      {value && (
        <>
          <ul className="skill-files">
            {value.files.map((file) => (
              <li key={file}>
                <File aria-hidden="true" />
                <span className="num">{file}</span>
              </li>
            ))}
          </ul>
          {value.truncated && <p role="status">{t('skills.filesTruncated')}</p>}
          <p className="skill-library-path num">{value.path}</p>
          <button type="button" className="btn" disabled={busy} onClick={openEditor}>
            {t('skills.openEditor')}
          </button>
        </>
      )}
    </>
  )
}
