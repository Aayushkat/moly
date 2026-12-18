import { openSettings, useMoly } from '../store'
import { useEffect, useRef, useState } from 'react'
import type { Ticket, TicketList } from '../../../shared/types'
import { errorMessage } from '../format'
import { t } from '../strings/t'

export function TicketPicker({
  projectId,
  selected,
  onSelect,
  disabled
}: {
  projectId: string
  selected: Ticket | null
  onSelect: (ticket: Ticket | null) => void
  disabled: boolean
}): React.JSX.Element {
  const spaceId = useMoly(
    (store) => store.state?.projects.find(({ id }) => id === projectId)?.spaceId
  )
  const loadedProject = useRef<string | null>(null)
  const [lists, setLists] = useState<TicketList[]>([])
  const [allGithub, setAllGithub] = useState(false)
  const [filter, setFilter] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let active = true
    const githubOnly = loadedProject.current === projectId
    window.moly
      .listTickets(projectId, { allGithub, githubOnly })
      .then(
        (result) => {
          if (active) {
            loadedProject.current = projectId
            setLists((previous) =>
              githubOnly
                ? [...previous.filter((list) => list.provider !== 'github'), ...result]
                : result
            )
          }
        },
        (failure) => {
          if (active) setError(errorMessage(failure))
        }
      )
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [projectId, allGithub])
  const query = filter.toLowerCase()
  const isSelected = (ticket: Ticket): boolean =>
    selected?.provider === ticket.provider && selected.id === ticket.id
  const matchesFilter = (ticket: Ticket): boolean =>
    `${ticket.id} ${ticket.title} ${ticket.state}`.toLowerCase().includes(query)
  return (
    <div className="grid gap-3">
      <input
        className="input"
        aria-label={t('tickets.filter')}
        placeholder={t('tickets.filter')}
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
      />
      {loading && <p role="status">{t('tickets.loading')}</p>}
      {error && <p role="alert">{error}</p>}
      {lists.map((list) => {
        const rows = list.tickets.filter((ticket) => isSelected(ticket) || matchesFilter(ticket))
        const unconfigured =
          list.error === t('tickets.noLinear') || list.error === t('tickets.noGithub')
        return (
          <section
            key={list.provider}
            aria-label={t(`tickets.${list.provider}`)}
            className="grid gap-1.5"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-medium">{t(`tickets.${list.provider}`)}</h3>
              {list.provider === 'github' && (
                <span className="flex items-center gap-2 text-xs text-muted">
                  {t('tickets.all')}
                  <button
                    type="button"
                    role="switch"
                    aria-label={t('tickets.all')}
                    aria-checked={allGithub}
                    className="toggle"
                    disabled={disabled}
                    onClick={() => {
                      setAllGithub(!allGithub)
                      setLoading(true)
                      setError(null)
                      if (selected?.provider === 'github') onSelect(null)
                    }}
                  />
                </span>
              )}
            </div>
            {list.error && (
              <p
                role={unconfigured ? undefined : 'alert'}
                className={unconfigured ? 'text-xs text-muted' : 'text-xs text-st-error'}
              >
                {list.error}
                {list.provider === 'linear' && spaceId && (
                  <button
                    type="button"
                    className="underline"
                    onClick={() => openSettings('general', spaceId, null, 'identity', 'push')}
                  >
                    {t('ticketSource.identity')}
                  </button>
                )}
                {list.provider === 'jira' && spaceId && (
                  <button
                    type="button"
                    className="underline"
                    onClick={() => openSettings('jira', spaceId, null, null, 'push')}
                  >
                    {t('jira.filter.title')}
                  </button>
                )}
              </p>
            )}
            <div className="-mx-2 max-h-40 overflow-y-auto">
              {!list.error && rows.length === 0 && (
                <p className="px-2 text-xs text-muted">{t('tickets.empty')}</p>
              )}
              {rows.map((ticket) => (
                <button
                  key={ticket.id}
                  type="button"
                  disabled={disabled}
                  aria-pressed={isSelected(ticket)}
                  className="menu-item aria-pressed:bg-sel"
                  onClick={() => onSelect(ticket)}
                >
                  <span className="num w-[72px] shrink-0 truncate text-[11px] text-muted">
                    {ticket.id}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-medium" title={ticket.title}>
                    {ticket.title}
                  </span>
                  <span className="shrink-0 text-[11px] text-muted">{ticket.state}</span>
                </button>
              ))}
            </div>
          </section>
        )
      })}
    </div>
  )
}
