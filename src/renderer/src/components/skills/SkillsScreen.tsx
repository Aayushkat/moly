import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { RefreshCw } from 'lucide-react'
import type {
  InstalledPlugin,
  PackSkill,
  SkillPack,
  SkillPreset,
  SkillsScope,
  SkillsSnapshot
} from '../../../../shared/types'
import { t } from '../../strings/t'
import { isNamedSkillsPage, openSkillsPage, useMoly } from '../../store'
import { ErrorBanner } from '../ErrorBanner'
import { AgentAccessView } from './AgentAccessView'
import { BackupView } from './BackupView'
import { ActivityView } from './ActivityView'
import { UpdatesView } from './UpdatesView'
import { LibraryView } from './LibraryView'
import { ScopeView } from './ScopeView'
import { PresetEditor } from './PresetEditor'
import { PresetView } from './PresetView'
import { PresetApply } from './PresetApply'
import { SkillFlowEditor } from './SkillFlowEditor'
import { SkillFlowView } from './SkillFlowView'
import { SkillFlowsView } from './SkillFlowsView'
import { scopeKey, failure, presetResult } from './view-model'
import { useLoaded, useSkillUsage } from './hooks'
import { SkillDetail } from './SkillDetail'
import { HistoryReading } from './HistoryReading'
import { AddSkillDialog } from './AddSkillDialog'
import { SkillsSidebar } from './SkillsSidebar'
import { TidyView } from './TidyView'
import { OverviewView } from './OverviewView'
import { ConfigOverview } from '../ConfigOverview'
import {
  fixedIn,
  packTick,
  placeRows,
  placeSkills,
  spaceIdOf,
  spaceOf,
  tooBigForRepository,
  type PlaceChange,
  type PlaceRow,
  type PlaceWorld
} from './places'
import { PlaceView, type PlaceViewKind } from './PlaceView'
import { TooBigDialog } from './TooBigDialog'
import { DeletePackDialog } from './DeletePackDialog'
import { PutBackBar, type TrashedPack } from './PutBackBar'
import { isDeletable, type DeletablePack } from './pack-delete'
import { tidySuggestions } from './tidy'

// The Skills screen owns the app sidebar while it is open, so it renders both grid cells.
type TooBig = { space: SkillsScope; name: string; size: number } & (
  { single: true; pack: SkillPack | null } | { single: false; pack: SkillPack }
)

export function SkillsScreen({ notices }: { notices?: ReactNode }): React.JSX.Element {
  const [creatingPreset, setCreatingPreset] = useState(false)
  const [creatingFlow, setCreatingFlow] = useState(false)
  const [applying, setApplying] = useState<{ preset: SkillPreset; scope?: SkillsScope } | null>(
    null
  )
  const [notice, setNotice] = useState<{ page: string; text: string; error?: boolean } | null>(null)
  const [shown, setShown] = useState<{
    page: string
    view: PlaceViewKind
    pack: string | null
  } | null>(null)
  const [switching, setSwitching] = useState(false)
  const [adding, setAdding] = useState(false)
  const [tooBig, setTooBig] = useState<TooBig | null>(null)
  const [deleting, setDeleting] = useState<DeletablePack | null>(null)
  const [trashed, setTrashed] = useState<TrashedPack | null>(null)
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set())
  const spaces = useMoly((store) => store.state?.spaces)
  const projects = useMoly((store) => store.state?.projects)
  const page = useMoly((store) => store.skillsPage)
  const [detail, setDetail] = useState<string | null>(null)
  const [data, setData] = useState<SkillsSnapshot | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [updating, setUpdating] = useState(false)
  const active = useRef(false)
  const inFlight = useRef<Promise<void> | null>(null)
  const pending = useRef(false)
  const readSnapshot = useCallback((background = false): Promise<void> => {
    if (inFlight.current) {
      pending.current = true
      return inFlight.current
    }
    inFlight.current = (async () => {
      let joinRunning = background
      if (background) setUpdating(true)
      do {
        pending.current = false
        try {
          const value = await (joinRunning ? window.moly.refreshSkills() : window.moly.readSkills())
          joinRunning = false
          if (active.current && !pending.current) {
            setData(value)
            setDetail((name) =>
              value.skills.some((skill) => skill.name === name && !skill.error) ? name : null
            )
            setError(null)
          }
        } catch (error) {
          if (active.current && !pending.current) setError(failure(error, t('skills.loadFailed')))
        }
      } while (active.current && pending.current)
      inFlight.current = null
      if (background && active.current) setUpdating(false)
    })()
    return inFlight.current
  }, [])
  const refresh = useCallback(() => readSnapshot(), [readSnapshot])
  function openDetail(name: string): void {
    setDetail(name)
    void refresh()
  }
  useEffect(() => {
    active.current = true
    window.moly
      .readSkillsCache()
      .then((cached) => {
        if (active.current && cached) setData((current) => current ?? cached)
      })
      .catch((error: unknown) => {
        if (active.current) setError(failure(error, t('skills.loadFailed')))
      })
      .finally(() => {
        if (active.current) void readSnapshot(true)
      })
    return () => {
      active.current = false
      pending.current = false
    }
  }, [readSnapshot])
  const loadedUpdates = useLoaded(
    () => window.moly.readSkillUpdates(),
    [],
    'skills.updatesFailed',
    (event, { set }) => {
      if (event.type !== 'skill-updates') return
      set(event.snapshot)
      void refresh()
    }
  )
  const ownSpaceIds = (spaces ?? [])
    .filter((space) => space.configMode === 'own')
    .map((space) => space.id)
  const plugins = useLoaded(
    async () => {
      const [base, settled] = await Promise.all([
        window.moly.listPlugins(),
        Promise.allSettled(ownSpaceIds.map((id) => window.moly.listPlugins(id)))
      ])
      const lists: Record<string, InstalledPlugin[]> = {}
      const errors: Record<string, string> = {}
      settled.forEach((result, index) => {
        const id = ownSpaceIds[index]
        if (id === undefined) return
        if (result.status === 'fulfilled') lists[id] = result.value
        else errors[id] = t('skills.pluginsFailed')
      })
      return { base, sets: lists, errors }
    },
    [ownSpaceIds.join()],
    'skills.pluginsFailed'
  )
  const history = useSkillUsage()
  const updates = loadedUpdates.value
  const shownError = error ?? loadedUpdates.error ?? plugins.error
  const world = useMemo(
    (): PlaceWorld | null =>
      data && {
        scopes: data.scopes,
        packs: data.packs,
        skills: data.skills,
        spaces: spaces ?? [],
        projects: projects ?? [],
        plugins: plugins.value?.base ?? [],
        setPlugins: plugins.value?.sets ?? {}
      },
    [data, spaces, projects, plugins.value]
  )
  const rows = useMemo(() => (world ? placeRows(world) : []), [world])
  const suggestions = useMemo(() => {
    const base = world?.scopes.find(({ scope }) => scope.kind === 'base')
    return world && base
      ? tidySuggestions(world, placeSkills(world, base), history.usage, new Date())
      : []
  }, [world, history.usage])
  const scope = data?.scopes.find((scope) => scopeKey(scope.scope) === page)
  const placeSpaceId = world && scope ? spaceIdOf(world, scope) : null
  const setPluginsError = placeSpaceId === null ? undefined : plugins.value?.errors[placeSpaceId]
  const row = rows.find((candidate) => candidate.key === page)
  const shownHere = shown?.page === page ? shown : null
  function show(view: PlaceViewKind, pack: string | null): void {
    setShown({ page, view, pack })
  }
  async function switchInPlace(
    place: PlaceRow,
    name: string,
    { names, plugin, on }: PlaceChange
  ): Promise<void> {
    setSwitching(true)
    try {
      const result = await window.moly.setPlaceSkills(place.scope.scope, names, plugin, on)
      const done = t(on ? 'skills.onIn' : 'skills.offIn', { name, place: place.scope.label })
      const issues = result.skipped + result.kept + result.failed.length > 0
      const lines = [done, ...result.notes, ...(issues ? [presetResult(result)] : [])]
      setNotice({ page: place.key, text: lines.join('\n') })
    } catch (error) {
      setNotice({ page: place.key, text: failure(error, t('skills.changeFailed')), error: true })
    } finally {
      await refresh()
      setSwitching(false)
    }
  }
  function tick(
    place: PlaceRow,
    pack: SkillPack,
    skill: PackSkill | null,
    change: PlaceChange
  ): void {
    const space = world && spaceOf(world, place.scope)
    const name = skill?.name ?? pack.name
    const size = skill?.size ?? pack.size
    if (space && tooBigForRepository(place, size, change.on))
      setTooBig(
        skill
          ? { space, pack, name, size, single: true }
          : { space, pack, name, size, single: false }
      )
    else void switchInPlace(place, name, change)
  }
  function refuseTooBig(place: PlaceRow, name: string): boolean {
    const pack = world?.packs.find((candidate) => candidate.skills.some((s) => s.name === name))
    const size = world?.skills.find((s) => s.name === name)?.size
    const space = world && spaceOf(world, place.scope)
    if (size === undefined || !space || !tooBigForRepository(place, size, true)) return false
    setTooBig({ space, pack: pack ?? null, name, size, single: true })
    return true
  }
  // A pack or skill too big for a repository can still be turned on in the project's space.
  function inSpace({ space, pack, name, single }: TooBig): (() => void) | null {
    const row = rows.find((candidate) => candidate.scope === space)
    if (!world || !row) return null
    const fixed = fixedIn(world, row.scope)
    const change = single
      ? pack && fixed(pack, name)
        ? null
        : { names: [name], plugin: null, on: true }
      : packTick(row, pack, fixed)
    if (!change || 'fixed' in change) return null
    return () => {
      setTooBig(null)
      void switchInPlace(row, name, { ...change, on: true })
    }
  }
  function askDelete(pack: SkillPack): void {
    if (isDeletable(pack)) setDeleting(pack)
  }
  const preset = data?.presets.find((preset) => page === `preset:${preset.id}`)
  const flow = data?.skillFlows.find((flow) => page === `flow:${flow.id}`)
  const skill = data?.skills.find((skill) => skill.name === detail && !skill.error)
  // A flow deleted since its page was opened leaves the reader on the list of flows.
  const flowsPage = page === 'flows' || (page.startsWith('flow:') && !flow)
  const overview =
    page === 'overview' ||
    (data !== null && !isNamedSkillsPage(page) && !flowsPage && !scope && !preset && !flow)
  return (
    <>
      <SkillsSidebar
        world={world}
        rows={rows}
        busy={switching}
        tickPack={(place, pack, change) => tick(place, pack, null, change)}
        openPack={(pack) => show('packs', pack.id)}
        presets={data?.presets ?? []}
        flows={data?.skillFlows ?? []}
        usage={history.usage}
        tidyCount={suggestions.length}
        updateCount={updates?.updates.length ?? 0}
        addSkill={data && (() => setAdding(true))}
        newPreset={() => setCreatingPreset(true)}
        newFlow={() => setCreatingFlow(true)}
      />
      <main className="working-card flex min-h-0 min-w-0 flex-col bg-bg">
        {notices}
        <section
          aria-label={t('config.title')}
          className="skills-screen flex min-h-0 flex-1 flex-col"
        >
          {shownError && (
            <ErrorBanner
              message={shownError}
              onRetry={() => {
                if (loadedUpdates.error) loadedUpdates.reload()
                if (plugins.error) plugins.reload()
                void readSnapshot(true)
              }}
            />
          )}
          {setPluginsError && <ErrorBanner message={setPluginsError} onRetry={plugins.reload} />}
          {!data ? (
            !shownError && (
              <p role="status" className="p-6 text-xs text-muted">
                {t('skills.loading')}
              </p>
            )
          ) : (
            <div className="min-w-0 flex-1 overflow-auto">
              {updating && (
                <div role="status" className="skills-loadbar">
                  <RefreshCw aria-hidden className="size-4 animate-spin" />
                  {t('skills.updating')}{' '}
                  <span className="text-faint">{t('skills.updatingHint')}</span>
                </div>
              )}
              <HistoryReading reading={history.reading} error={history.error} />
              <div className="skills-inner">
                {notice?.page === page && !row && (
                  <p role="status" className="skills-note whitespace-pre-line">
                    {notice.text}
                  </p>
                )}
                {overview ? (
                  world && (
                    <OverviewView
                      world={world}
                      rows={rows}
                      usage={history.usage}
                      suggestions={suggestions}
                      refresh={refresh}
                    />
                  )
                ) : preset ? (
                  <PresetView
                    key={preset.id}
                    preset={preset}
                    data={data}
                    refresh={refresh}
                    deleted={() => openSkillsPage('library')}
                    apply={() => setApplying({ preset })}
                    openScope={openSkillsPage}
                  />
                ) : flow ? (
                  <SkillFlowView
                    key={flow.id}
                    flow={flow}
                    data={data}
                    refresh={refresh}
                    deleted={() => openSkillsPage('flows')}
                  />
                ) : flowsPage ? (
                  <SkillFlowsView flows={data.skillFlows} newFlow={() => setCreatingFlow(true)} />
                ) : page === 'tidy' ? (
                  world && (
                    <TidyView
                      world={world}
                      rows={rows}
                      usage={history.usage}
                      refresh={refresh}
                      gone={gone}
                      askDelete={askDelete}
                    />
                  )
                ) : page === 'updates' ? (
                  updates && <UpdatesView data={data} updates={updates} refresh={refresh} />
                ) : page === 'agents' ? (
                  <AgentAccessView />
                ) : page === 'backup' ? (
                  <BackupView refresh={refresh} />
                ) : page === 'activity' ? (
                  <ActivityView />
                ) : page === 'config' ? (
                  <ConfigOverview />
                ) : scope ? (
                  <>
                    {world && row && (
                      <PlaceView
                        world={world}
                        row={row}
                        usage={history.usage}
                        view={shownHere?.view ?? 'packs'}
                        focus={shownHere?.pack ?? null}
                        show={show}
                        busy={switching}
                        message={notice?.page === page ? notice : null}
                        switchSkill={(pack, skill, on) =>
                          tick(row, pack, skill, { names: [skill.name], plugin: null, on })
                        }
                        askDelete={askDelete}
                        refresh={() => void refresh()}
                      />
                    )}
                    <ScopeView
                      key={scopeKey(scope.scope)}
                      scope={scope}
                      presets={data.presets}
                      applyPreset={(preset) => setApplying({ preset, scope })}
                      scopes={data.scopes}
                      skills={data.skills}
                      refresh={refresh}
                      refuseTooBig={(name) => (row ? refuseTooBig(row, name) : false)}
                      openDetail={openDetail}
                      openBase={() => openSkillsPage(scopeKey({ kind: 'base' }))}
                    />
                  </>
                ) : (
                  updates && (
                    <LibraryView
                      updates={updates}
                      openUpdates={() => openSkillsPage('updates')}
                      openPreset={(id) => openSkillsPage(`preset:${id}`)}
                      data={data}
                      usage={history.usage}
                      openDetail={openDetail}
                      refresh={refresh}
                    />
                  )
                )}
              </div>
            </div>
          )}
        </section>
      </main>
      {data && adding && (
        <AddSkillDialog
          data={data}
          close={() => setAdding(false)}
          added={(skipped) => {
            setAdding(false)
            if (skipped.length > 0)
              setNotice({ page, text: t('skills.skipped', { paths: skipped.join(', ') }) })
            void refresh()
          }}
        />
      )}
      {tooBig && (
        <TooBigDialog
          name={tooBig.name}
          size={tooBig.size}
          single={tooBig.single}
          space={tooBig.space.label}
          turnOnInSpace={inSpace(tooBig)}
          pickSingles={
            tooBig.single
              ? null
              : () => {
                  setTooBig(null)
                  show('packs', tooBig.pack.id)
                }
          }
          close={() => setTooBig(null)}
        />
      )}
      {deleting && (
        <DeletePackDialog
          pack={deleting}
          usage={history.usage}
          close={() => setDeleting(null)}
          deleted={({ id, size }) => {
            setDeleting(null)
            setTrashed({ id, packId: deleting.id, name: deleting.name, size })
            setGone((all) => new Set([...all, deleting.id]))
            void refresh()
          }}
        />
      )}
      {trashed && (
        <PutBackBar
          key={trashed.id}
          trashed={trashed}
          restored={(notice) => {
            setTrashed(null)
            if (notice !== null) setNotice({ page, text: notice })
            setGone((all) => new Set([...all].filter((id) => id !== trashed.packId)))
            void refresh()
          }}
          dismiss={() => setTrashed(null)}
        />
      )}
      {data && creatingPreset && (
        <PresetEditor
          skills={data.skills}
          close={() => setCreatingPreset(false)}
          saved={async (id) => {
            await refresh()
            openSkillsPage(`preset:${id}`)
          }}
        />
      )}
      {data && creatingFlow && (
        <SkillFlowEditor
          skills={data.skills}
          close={() => setCreatingFlow(false)}
          saved={async (id) => {
            await refresh()
            openSkillsPage(`flow:${id}`)
          }}
        />
      )}
      {data && applying && (
        <PresetApply
          preset={applying.preset}
          scopes={data.scopes}
          initialScope={applying.scope}
          close={() => setApplying(null)}
          applied={async (result) => {
            setNotice({ page, text: presetResult(result) })
            await refresh()
          }}
        />
      )}
      {data && skill && (
        <SkillDetail
          key={skill.name}
          skill={skill}
          data={data}
          usage={history.usage}
          close={() => setDetail(null)}
          refresh={refresh}
        />
      )}
    </>
  )
}
