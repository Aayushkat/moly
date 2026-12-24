import { ChevronDown } from 'lucide-react'
import { useEffect } from 'react'
import { grokUncheckedNotice } from '../../../shared/cli-versions'
import type { SelfCheckResult } from '../../../shared/types'
import { usePopover } from '../hooks'
import { checkName } from '../self-check-view'
import { run, useMoly } from '../store'
import { t } from '../strings/t'
import { StatusGlyph } from './StatusGlyph'

function agentCheckName(result: SelfCheckResult): string {
  const { agent } = result
  const name = agent === 'github' ? t('accounts.github') : t(`accountsPage.vendor.${agent}`)
  return `${name} · ${checkName(result)}`
}

interface Entry {
  names: string
  detail: string
}

// Checks that ended for the same reason, as one entry.
function byReason(results: SelfCheckResult[]): Entry[] {
  return [...Map.groupBy(results, ({ detail }) => detail)].map(([detail, group]) => ({
    detail,
    names: group.map(agentCheckName).join(', ')
  }))
}

export function SelfCheckSection(): React.JSX.Element {
  const check = useMoly((store) => store.cliCheck)
  const checkError = useMoly((store) => store.cliCheckError)
  const notice =
    check?.state === 'verified'
      ? t('selfcheck.verified')
      : (checkError ?? t('selfcheck.notVerified'))
  const grokNotice = check ? grokUncheckedNotice(check.current) : null

  const running = check?.state === 'running'
  const results = check?.results
  const failed = byReason(results?.filter(({ state }) => state === 'failed') ?? [])
  const skipped = byReason(results?.filter(({ state }) => state === 'skipped') ?? [])
  const hasDetails = failed.length > 0 || skipped.length > 0
  const asked = useMoly((store) => store.settingsFocus === 'self-check')
  const { open, setOpen, ref } = usePopover<HTMLDivElement>()
  // By content: every cli-check event is a fresh copy, also one that only re-read a version.
  const listed = JSON.stringify(results?.filter(({ state }) => state !== 'passed'))
  // The list opens by itself when what it holds changes and when the update card asks for it.
  useEffect(() => {
    setOpen(hasDetails)
    if (asked) useMoly.setState({ settingsFocus: null })
  }, [listed, hasDetails, asked, setOpen])
  const start = (): void => run(window.moly.runSelfCheck())
  return (
    <div ref={ref} className="relative flex flex-wrap items-center gap-2 text-xs text-muted">
      {grokNotice && (
        <span className="max-w-[260px] truncate px-1.5" title={grokNotice}>
          {grokNotice}
        </span>
      )}
      {running ? (
        <span role="status" className="flex items-center gap-1.5 px-1.5">
          <StatusGlyph state="running" />
          {t('selfcheck.checking')}
        </span>
      ) : hasDetails ? (
        <button
          type="button"
          className="inline-flex h-[26px] items-center gap-1 rounded-md px-1.5 hover:bg-fill hover:text-fg"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {notice}
          <ChevronDown className="lucide size-3.5" />
        </button>
      ) : (
        <span className="flex max-w-[260px] items-center gap-1.5 px-1.5" title={notice}>
          {checkError && <StatusGlyph state="error" />}
          <span className="truncate">{notice}</span>
        </span>
      )}
      <button type="button" className="btn btn-lg btn-ghost" disabled={running} onClick={start}>
        {t('selfcheck.run')}
      </button>
      {open && hasDetails && (
        <div
          role="dialog"
          aria-label={t('selfcheck.title')}
          className="pop top-full right-0 mt-1 w-[340px] whitespace-normal"
        >
          {failed.length > 0 && (
            <Entries glyph="error" title={t('selfcheck.failures')} entries={failed} />
          )}
          {skipped.length > 0 && (
            <Entries glyph="paused" title={t('selfcheck.skipped')} entries={skipped} />
          )}
        </div>
      )}
    </div>
  )
}

function Entries({
  glyph,
  title,
  entries
}: {
  glyph: 'error' | 'paused'
  title: string
  entries: Entry[]
}): React.JSX.Element {
  return (
    <section>
      <h2 className="flex items-center gap-1.5 px-2 pt-1.5 pb-1 text-[11px] font-semibold text-muted">
        <span className="flex" aria-hidden="true">
          <StatusGlyph state={glyph} />
        </span>
        {title}
      </h2>
      <ul className="flex flex-col gap-2 px-2 pb-1.5">
        {entries.map(({ names, detail }) => (
          <li key={detail}>
            <div className="text-muted">{names}</div>
            <div className="text-fg [overflow-wrap:anywhere]">{detail}</div>
          </li>
        ))}
      </ul>
    </section>
  )
}
