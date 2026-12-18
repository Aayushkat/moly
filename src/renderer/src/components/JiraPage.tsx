import { useState } from 'react'
import type { AppState, Space } from '../../../shared/types'
import { DEFAULT_JIRA_FILTER, JIRA_FILTER_MAX } from '../../../shared/jira'
import { errorMessage } from '../format'
import { useSetupCheck } from '../hooks'
import { openNewTask, openSettings } from '../store'
import { t } from '../strings/t'
import { CheckRow } from './CheckRow'
import { Page } from './Page'
import { Section } from './Section'
import { StatusGlyph } from './StatusGlyph'

export function JiraPage({ state, space }: { state: AppState; space: Space }): React.JSX.Element {
  const {
    setup,
    loading,
    error: checkError
  } = useSetupCheck(
    window.moly.jiraSetup,
    space.id,
    `${space.identity.jiraAccountId}\n${space.jiraFilter}`
  )
  const [draft, setDraft] = useState(space.jiraFilter ?? '')
  const [saveError, setSaveError] = useState<string | null>(null)

  const save = (): void => {
    window.moly.setJiraFilter(space.id, draft).then(
      () => setSaveError(null),
      (failure: unknown) => setSaveError(errorMessage(failure))
    )
  }
  const hasProject = state.projects.some((project) => project.spaceId === space.id)
  return (
    <Page title={t('jira.title')}>
      <p className="pb-5 text-xs leading-[18px] text-muted">{t('jira.lead')}</p>
      <Section
        title={t('ticketSource.setup')}
        lead={t('ticketSource.setupLead')}
        action={
          !loading &&
          setup?.ready && (
            <span className="flex items-center gap-1.5 text-xs text-muted">
              <StatusGlyph state="done" />
              {t('ticketSource.ready')}
            </span>
          )
        }
      >
        {checkError && (
          <p role="alert" className="text-xs text-st-error">
            {checkError}
          </p>
        )}
        <div className="grid w-full gap-4">
          <CheckRow
            title={t('jira.key.title')}
            detail={t('jira.key.detail')}
            check={setup?.key}
            loading={loading}
          >
            <button
              type="button"
              className="btn shrink-0"
              onClick={() => openSettings('general', space.id, null, 'identity', 'push')}
            >
              {t('ticketSource.identity')}
            </button>
          </CheckRow>
          <CheckRow
            title={t('jira.source.title')}
            detail={t('jira.source.detail')}
            check={setup?.tickets}
            loading={loading}
          >
            <button
              type="button"
              className="btn shrink-0"
              disabled={!hasProject}
              title={hasProject ? undefined : t('ticketSource.noProject')}
              onClick={() => openNewTask(null, { from: 'ticket', spaceId: space.id })}
            >
              {t('ticketSource.open')}
            </button>
          </CheckRow>
        </div>
      </Section>
      <Section title={t('jira.filter.title')} lead={t('jira.filter.lead')}>
        <form
          className="flex w-full gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            save()
          }}
        >
          <input
            className="input min-w-0 flex-1 font-mono text-xs"
            aria-label={t('jira.filter.label')}
            placeholder={DEFAULT_JIRA_FILTER}
            maxLength={JIRA_FILTER_MAX}
            spellCheck={false}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
          <button
            type="submit"
            className="btn shrink-0"
            disabled={draft.trim() === (space.jiraFilter ?? '')}
          >
            {t('jira.filter.save')}
          </button>
        </form>
        {saveError && (
          <p role="alert" className="text-xs text-st-error">
            {saveError}
          </p>
        )}
      </Section>
    </Page>
  )
}
