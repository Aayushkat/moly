import { useState } from 'react'
import { Check, Download, List, Plus, RefreshCw, Search, Tag, Trash2, X } from 'lucide-react'
import type { SkillsSnapshot, SkillUpdatesSnapshot, SkillUsage } from '../../../../shared/types'
import { badgeLabel } from '../../format'
import { t } from '../../strings/t'
import { ErrorBanner } from '../ErrorBanner'
import { SessionNote } from './SessionNote'
import { SkillUse } from './SkillUse'
import { LibraryActionDialog, type LibraryAction } from './LibraryActionDialog'
import { matchesSkillTags, scopeKey, skillPlaces, sourceDetails } from './view-model'
import { useAction } from './hooks'
import {
  LIBRARY_FILTERS,
  LIBRARY_ORDERS,
  libraryOrder,
  libraryUse,
  matchesLibraryFilter,
  sortLibrary,
  type LibraryFilter
} from './library-usage'

const ORDER = 'moly.skills.librarySort'

const BATCH = [
  ['place', Plus, 'skillBatch.turnOn'],
  ['tag', Tag, 'skillBatch.tag'],
  ['preset', List, 'skillBatch.preset'],
  ['export', Download, 'skillBatch.export'],
  ['remove', Trash2, 'skillBatch.remove']
] as const

export function LibraryView({
  data,
  usage,
  updates,
  openUpdates,
  openDetail,
  openPreset,
  refresh
}: {
  data: SkillsSnapshot
  usage: SkillUsage | null
  updates: SkillUpdatesSnapshot
  openUpdates: () => void
  openDetail: (name: string) => void
  openPreset: (id: string) => void
  refresh: () => Promise<void>
}): React.JSX.Element {
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  // names is null when the dialog acts on the selection, or one card's skill otherwise.
  const [dialog, setDialog] = useState<{ action: LibraryAction; names: string[] | null } | null>(
    null
  )
  const [tagFilters, setTagFilters] = useState<(string | null)[]>([])
  const [notice, setNotice] = useState<string | null>(null)
  const exporter = useAction()
  const checker = useAction()
  const error = exporter.error ?? checker.error
  const tags = [...new Set(data.skills.flatMap((skill) => skill.tags))].sort()
  const activeTagFilters = tagFilters.filter((tag) => tag === null || tags.includes(tag))
  if (activeTagFilters.length !== tagFilters.length) setTagFilters(activeTagFilters)
  function exitSelection(): void {
    setSelecting(false)
    setSelected([])
  }
  function pick(name: string): void {
    setSelected((current) =>
      current.includes(name) ? current.filter((item) => item !== name) : [...current, name]
    )
  }
  function exportZip(): Promise<void> {
    return exporter.run(async () => {
      setNotice(t('skillBatch.exported', { path: await window.moly.exportSkillZip(names) }))
    }, 'skillBatch.failed')
  }
  const pending = new Set(updates.updates.map((item) => item.name))
  function check(): Promise<void> {
    return checker.run(async () => {
      await window.moly.checkSkillUpdates()
      void refresh()
    }, 'skills.updatesFailed')
  }
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<LibraryFilter>('all')
  const [order, setOrder] = useState(() => libraryOrder(localStorage.getItem(ORDER)))
  const now = new Date()
  const rows = data.skills
    .map((skill) => ({
      skill,
      places: skillPlaces(data.scopes, skill.name),
      use: libraryUse(skill, data.scopes, usage)
    }))
    .filter(
      ({ skill, places, use }) =>
        `${skill.name} ${skill.description} ${skill.tags.join(' ')}`
          .toLowerCase()
          .includes(query.toLowerCase()) &&
        matchesSkillTags(skill.tags, activeTagFilters) &&
        matchesLibraryFilter(filter, {
          on: places.length > 0,
          use,
          pending: pending.has(skill.name)
        })
    )
  const skills = sortLibrary(rows, order)
  const names = selected.filter((name) => skills.some(({ skill }) => skill.name === name))
  if (names.length !== selected.length) setSelected(names)
  return (
    <>
      <header className="skills-head skills-library-head">
        <div>
          <h2>{t('skills.library')}</h2>
          <p>{t('skills.libraryIntro')}</p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            className="btn btn-lg"
            disabled={checker.busy || updates.checking}
            onClick={() => void check()}
          >
            <RefreshCw aria-hidden="true" />
            {t(updates.checking ? 'skills.checking' : 'skills.checkForUpdates')}
          </button>
          <button
            type="button"
            className="btn btn-lg"
            aria-pressed={selecting}
            disabled={exporter.busy}
            onClick={() => (selecting ? exitSelection() : setSelecting(true))}
          >
            <Check aria-hidden="true" />
            {t('skillBatch.select')}
          </button>
        </div>
      </header>
      {error && <ErrorBanner message={error} />}
      <SessionNote />
      <div className="skills-toolbar">
        <label className="skills-search">
          <Search aria-hidden="true" />
          <input
            aria-label={t('skills.search')}
            placeholder={t('skills.search')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <div className="seg" role="group" aria-label={t('skills.libraryFilter')}>
          {LIBRARY_FILTERS.map((choice) => (
            <button
              key={choice}
              type="button"
              aria-pressed={filter === choice}
              onClick={() => setFilter(choice)}
            >
              {t(`skills.${choice}`)}
              {choice === 'updates' && pending.size > 0 && (
                <span className="badge">{badgeLabel(pending.size)}</span>
              )}
            </button>
          ))}
        </div>
        <select
          className="input"
          aria-label={t('skills.librarySort')}
          value={order}
          onChange={(event) => {
            const next = libraryOrder(event.target.value)
            localStorage.setItem(ORDER, next)
            setOrder(next)
          }}
        >
          {LIBRARY_ORDERS.map((choice) => (
            <option key={choice} value={choice}>
              {t(`skills.librarySortBy.${choice}`)}
            </option>
          ))}
        </select>
      </div>
      <div className="skill-filter-chips" aria-label={t('skillBatch.tags')}>
        <Tag aria-hidden="true" />
        <button
          type="button"
          className="preset-chip skill-chip-dashed truncate"
          onClick={() => setDialog({ action: 'manage', names: null })}
        >
          {t('skillBatch.manage')}
        </button>
        {[...tags, null].map((tag) => (
          <button
            type="button"
            className={`preset-chip truncate ${tag === null ? 'skill-chip-dashed' : ''}`}
            key={tag === null ? 'untagged' : `tag:${tag}`}
            title={tag ?? t('skillBatch.untagged')}
            aria-pressed={activeTagFilters.includes(tag)}
            onClick={() =>
              setTagFilters((current) =>
                current.includes(tag)
                  ? current.filter((item) => item !== tag)
                  : tag === null
                    ? [null]
                    : [...current.filter((item) => item !== null), tag]
              )
            }
          >
            {tag === null ? t('skillBatch.untagged') : tag}
          </button>
        ))}
      </div>
      {notice && (
        <p role="status" className="skills-note">
          {notice}
        </p>
      )}
      <div className="skills-grid">
        {skills.map(({ skill, places, use }) => {
          const { Icon, label, full } = sourceDetails(skill.source)
          return (
            <article
              key={skill.name}
              className={`skill-card ${selecting ? 'skill-selectable' : ''} ${names.includes(skill.name) ? 'is-picked' : ''}`}
              onClick={selecting && !exporter.busy ? () => pick(skill.name) : undefined}
            >
              <h3>
                {selecting && (
                  <label className="skill-card-select" onClick={(event) => event.stopPropagation()}>
                    <input
                      type="checkbox"
                      aria-label={skill.name}
                      checked={names.includes(skill.name)}
                      disabled={exporter.busy}
                      onChange={() => pick(skill.name)}
                    />
                  </label>
                )}
                {skill.error ? (
                  skill.name
                ) : (
                  <button
                    type="button"
                    className="skill-card-open"
                    disabled={exporter.busy}
                    onClick={() => {
                      if (!selecting) openDetail(skill.name)
                    }}
                  >
                    {skill.name}
                  </button>
                )}
                {pending.has(skill.name) && (
                  <button
                    type="button"
                    className="skill-state outdated skill-update-pill"
                    onClick={(event) => {
                      event.stopPropagation()
                      openUpdates()
                    }}
                  >
                    {t('skills.update')}
                  </button>
                )}
                <button
                  type="button"
                  className="icon-btn sm skill-card-remove"
                  aria-label={t('skillBatch.removeOne', { name: skill.name })}
                  title={t('skillBatch.removeOne', { name: skill.name })}
                  disabled={exporter.busy}
                  onClick={(event) => {
                    event.stopPropagation()
                    setDialog({ action: 'remove', names: [skill.name] })
                  }}
                >
                  <Trash2 aria-hidden="true" />
                </button>
              </h3>
              {skill.error ? (
                <p role="alert" className="skill-error">
                  {skill.error}
                </p>
              ) : (
                <p className="skill-description">{skill.description}</p>
              )}
              <SkillUse use={use} now={now} />
              <div className="skill-tags">
                {skill.tags.map((tag) => (
                  <span key={tag} className="truncate" title={tag}>
                    {tag}
                  </span>
                ))}
              </div>
              <footer>
                <Icon aria-hidden="true" />
                <span className="skill-source truncate" title={full}>
                  {label}
                </span>
                {places.length ? (
                  places.map((scope) => (
                    <span className="skill-where" key={scopeKey(scope.scope)}>
                      {scope.label}
                    </span>
                  ))
                ) : (
                  <span>{t('skills.notInUse')}</span>
                )}
              </footer>
            </article>
          )
        })}
      </div>
      {selecting && names.length > 0 && (
        <div
          className="skills-batch"
          aria-label={t('skillBatch.selected', { count: names.length })}
        >
          <span className="text-muted" role="status">
            {t('skillBatch.selected', { count: names.length })}
          </span>
          {BATCH.map(([choice, Icon, label]) => (
            <button
              key={choice}
              type="button"
              className="btn"
              disabled={exporter.busy}
              onClick={() =>
                choice === 'export' ? void exportZip() : setDialog({ action: choice, names: null })
              }
            >
              <Icon aria-hidden="true" />
              {t(label)}
            </button>
          ))}
          <button
            type="button"
            className="icon-btn sm"
            disabled={exporter.busy}
            aria-label={t('skillBatch.close')}
            onClick={exitSelection}
          >
            <X aria-hidden="true" />
          </button>
        </div>
      )}
      {dialog && (
        <LibraryActionDialog
          action={dialog.action}
          data={data}
          names={dialog.names ?? names}
          refresh={refresh}
          openPreset={(id) => {
            exitSelection()
            openPreset(id)
          }}
          close={() => setDialog(null)}
          completed={(message, removed) => {
            if (message) setNotice(message)
            if (removed && dialog.names === null) exitSelection()
          }}
        />
      )}
      {!skills.length && (
        <p className="skills-empty">
          {t(
            !data.skills.length
              ? 'skills.empty'
              : filter === 'notUsed30' && usage === null
                ? 'skills.libraryUnusedPending'
                : 'skills.noMatch'
          )}
        </p>
      )}
    </>
  )
}
