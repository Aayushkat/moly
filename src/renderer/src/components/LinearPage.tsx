import { useCallback, useEffect, useRef, useState } from 'react'
import { BookOpen, MessageSquarePlus, CircleArrowRight, Link } from 'lucide-react'
import type { AppState, LinearCheck, LinearSetup, Space } from '../../../shared/types'
import { useCopyFeedback } from '../hooks'
import { errorMessage } from '../format'
import { openNewTask, openSettings } from '../store'
import { t } from '../strings/t'
import { Page } from './Page'
import { Section } from './Section'
import { StatusGlyph } from './StatusGlyph'

const prompts = [
  ['read', BookOpen],
  ['progress', MessageSquarePlus],
  ['status', CircleArrowRight],
  ['link', Link]
] as const

export function LinearPage({ state, space }: { state: AppState; space: Space }): React.JSX.Element {
  const [setup, setSetup] = useState<LinearSetup | null>(null)
  const [loading, setLoading] = useState(true)
  const [checkError, setCheckError] = useState<string | null>(null)
  const active = useRef(false)
  const request = useRef(0)
  const { feedback, copy } = useCopyFeedback()

  const load = useCallback((): Promise<void> => {
    const current = ++request.current
    return window.moly
      .linearSetup(space.id)
      .then((result) => {
        if (active.current && current === request.current) {
          setSetup(result)
          setCheckError(null)
        }
      })
      .catch((failure: unknown) => {
        if (active.current && current === request.current) setCheckError(errorMessage(failure))
      })
      .finally(() => {
        if (active.current && current === request.current) setLoading(false)
      })
  }, [space.id])
  useEffect(() => {
    active.current = true
    void load()
    return () => {
      active.current = false
    }
  }, [load, space.identity.linearAccountId])
  const hasProject = state.projects.some((project) => project.spaceId === space.id)
  return (
    <Page title={t('linear.title')}>
      <p className="pb-5 text-xs leading-[18px] text-muted">{t('linear.lead')}</p>
      <Section
        title={t('linear.setup')}
        lead={t('linear.setupLead')}
        action={
          !loading &&
          setup?.ready && (
            <span className="flex items-center gap-1.5 text-xs text-muted">
              <StatusGlyph state="done" />
              {t('linear.ready')}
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
              {t('linear.identity')}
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
              title={hasProject ? undefined : t('linear.source.noProject')}
              onClick={() => openNewTask(null, { from: 'ticket', spaceId: space.id })}
            >
              {t('linear.source.open')}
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

function CheckRow({
  title,
  detail,
  check,
  loading,
  children
}: {
  title: string
  detail: string
  check?: LinearCheck
  loading: boolean
  children: React.ReactNode
}): React.JSX.Element {
  const glyph = loading
    ? 'running'
    : check?.status === 'passed'
      ? 'done'
      : check?.status === 'failed'
        ? 'error'
        : 'idle'
  const failed = !loading && check?.status === 'failed'
  return (
    <div className="flex items-start gap-2.5">
      <span className="pt-0.5">
        <StatusGlyph state={glyph} />
      </span>
      <div className="min-w-0 flex-1">
        <h3 className="text-[13px] font-medium">{title}</h3>
        <p
          role={failed ? 'alert' : undefined}
          className={`text-xs leading-[18px] ${failed ? 'text-st-error' : 'text-muted'}`}
        >
          {loading ? t('linear.checking') : check?.message}
        </p>
        <p className="text-xs leading-[18px] text-muted">{detail}</p>
      </div>
      {children}
    </div>
  )
}
