import { BookOpen, MessageSquarePlus, CircleArrowRight, Link } from 'lucide-react'
import type { AppState, Space } from '../../../shared/types'
import { useCopyFeedback, useSetupCheck } from '../hooks'
import { openNewTask, openSettings } from '../store'
import { t } from '../strings/t'
import { Page } from './Page'
import { Section } from './Section'
import { CheckRow } from './CheckRow'
import { StatusGlyph } from './StatusGlyph'

const prompts = [
  ['read', BookOpen],
  ['progress', MessageSquarePlus],
  ['status', CircleArrowRight],
  ['link', Link]
] as const

export function LinearPage({ state, space }: { state: AppState; space: Space }): React.JSX.Element {
  const {
    setup,
    loading,
    error: checkError
  } = useSetupCheck(window.moly.linearSetup, space.id, space.identity.linearAccountId ?? '')
  const { feedback, copy } = useCopyFeedback()
  const hasProject = state.projects.some((project) => project.spaceId === space.id)
  return (
    <Page title={t('linear.title')}>
      <p className="pb-5 text-xs leading-[18px] text-muted">{t('linear.lead')}</p>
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
            title={t('linear.key.title')}
            detail={t('linear.key.detail')}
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
            title={t('linear.source.title')}
            detail={t('linear.source.detail')}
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
      <Section title={t('linear.prompts.title')} lead={t('linear.prompts.lead')}>
        <div className="w-full min-w-0">
          {prompts.map(([id, Icon]) => (
            <button
              key={id}
              type="button"
              className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-2.5 rounded px-2 py-2 text-left hover:bg-fill"
              onClick={() => void copy(t(`linear.prompts.${id}.text`))}
            >
              <Icon className="lucide size-3.5 shrink-0 text-muted" />
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium">
                  {t(`linear.prompts.${id}.title`)}
                </span>
                <span
                  className="block truncate text-xs text-muted"
                  title={t(`linear.prompts.${id}.text`)}
                >
                  {t(`linear.prompts.${id}.text`)}
                </span>
              </span>
              {feedback?.value === t(`linear.prompts.${id}.text`) && (
                <span
                  role={feedback.status === 'failed' ? 'alert' : 'status'}
                  className={`shrink-0 text-xs ${feedback.status === 'failed' ? 'text-st-error' : 'text-muted'}`}
                >
                  {t(feedback.status === 'failed' ? 'linear.prompts.copyFailed' : 'header.copied')}
                </span>
              )}
            </button>
          ))}
        </div>
      </Section>
    </Page>
  )
}
