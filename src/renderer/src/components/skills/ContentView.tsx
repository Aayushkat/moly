import { TextMessagePartProvider } from '@assistant-ui/react'
import type { LibrarySkill } from '../../../../shared/types'
import { t } from '../../strings/t'
import { formatDay, tokensLabel } from '../../format'
import { ErrorBanner } from '../ErrorBanner'
import { MarkdownTextPart } from '../aui/markdown'
import { useLoaded } from './hooks'
import { sourceDetails } from './view-model'

const FRONTMATTER = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/

export function ContentView({ skill }: { skill: LibrarySkill }): React.JSX.Element {
  const { name } = skill
  const {
    value: detail,
    error,
    reload
  } = useLoaded(() => window.moly.readSkillDetail(name), [name], 'skills.detailFailed')
  const { Icon, full } = sourceDetails(skill.source)
  const source = `${full}${skill.source.kind === 'git' && skill.source.subpath ? ` / ${skill.source.subpath}` : ''}`
  const frontmatter = detail?.markdown.match(FRONTMATTER)?.[0] ?? ''
  return (
    <>
      <dl className="skill-detail-meta">
        <dt>{t('skills.source')}</dt>
        <dd className="num truncate" title={source}>
          <Icon aria-hidden="true" className="skill-source-icon" />
          {source}
        </dd>
        {skill.source.kind === 'git' && (
          <>
            <dt>{t('skills.version')}</dt>
            <dd className="num">
              {skill.source.commit} · {skill.source.ref}
            </dd>
          </>
        )}
        <dt>{t('skills.added')}</dt>
        <dd>{formatDay(skill.addedAt)}</dd>
        <dt>{t('skills.runCost')}</dt>
        <dd className="num">
          {detail && t('skills.costTokens', { count: tokensLabel(detail.runTokens) })}
        </dd>
        <dt>{t('skills.tags')}</dt>
        <dd className="skill-tags">
          {skill.tags.map((tag) => (
            <span key={tag} className="truncate" title={tag}>
              {tag}
            </span>
          ))}
        </dd>
      </dl>
      {error && <ErrorBanner message={error} onRetry={reload} />}
      {!detail && !error && <p role="status">{t('skills.loading')}</p>}
      {detail && detail.formatIssues.length > 0 && (
        <div className="skill-format-warning" role="status">
          <p>{t('skills.formatWarning')}</p>
          <ul>
            {detail.formatIssues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        </div>
      )}
      {detail?.long && <p className="skill-long-hint">{t('skills.longHint')}</p>}
      {frontmatter && <pre className="skill-frontmatter">{frontmatter}</pre>}
      {detail && (
        <TextMessagePartProvider text={detail.markdown.slice(frontmatter.length)}>
          <MarkdownTextPart />
        </TextMessagePartProvider>
      )}
    </>
  )
}
