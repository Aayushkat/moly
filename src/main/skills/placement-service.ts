import {
  type AgentKind,
  type AppState,
  type MolyApi,
  type PresetResult,
  type SkillImportInput,
  type SkillActivityActor,
  type SkillActivityPlace,
  type SkillSource,
  type SkillTarget,
  type SkillUpdatesSnapshot,
  type TargetScope
} from '../../shared/types'
import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { hashSkillFolder } from './content-hash'
import { plural, t } from '../../renderer/src/strings/t'
import { LocalizedError } from '../../shared/localized-error'
import { paths } from '../paths'
import { appendSkillActivity } from './activity'
import { classifyPlacement } from './placement-state'
import {
  savePreset,
  deletePreset,
  reorderPresets,
  applyPreset,
  setSkillPlacements,
  type PlacementOptions
} from './presets'
import { saveSkillFlow, deleteSkillFlow } from './skill-flows'
import { adoptSkill, replaceForeignSkill, scanAdoptCopies, type AdoptCopy } from './adopt'
import { readSkillEdits, saveSkillEdits } from './edited-copies'
import { tagSkills, renameSkillTag, removeLibrarySkills, exportSkillZip } from './batch'
import { readLibraryIndex, recordSkillPlacement } from './library-index'
import { runGit } from './sources/git'
import { libraryBackup } from './backup'
import { skillUpdates } from './updates'
import {
  siblingTargets,
  skillTargets,
  skillTargetId,
  skillTargetPlace,
  targetsIn,
  targetsReadIn
} from './targets'
import { placeSkill, removeSkill, refreshSkill, cleanSkillStaging } from './placement'
import { moveLegacyCodexCopies } from './codex-legacy'
import { addSkills, inspectSkillSource, skillImportFailure } from './import-skills'

type SkillPlacementApi = Pick<
  MolyApi,
  | 'readSkillBackup'
  | 'configureSkillBackup'
  | 'backUpSkills'
  | 'restoreSkillBackup'
  | 'tagSkills'
  | 'renameSkillTag'
  | 'removeLibrarySkills'
  | 'exportSkillZip'
  | 'saveSkillPreset'
  | 'deleteSkillPreset'
  | 'reorderSkillPresets'
  | 'saveSkillFlow'
  | 'deleteSkillFlow'
  | 'applySkillPreset'
  | 'placeSkills'
  | 'replaceForeignSkill'
  | 'adoptSkill'
  | 'beginAdoptRun'
  | 'endAdoptRun'
  | 'placeSkill'
  | 'removeSkill'
  | 'refreshSkill'
  | 'inspectSkillSource'
  | 'addSkills'
  | 'readSkillUpdates'
  | 'checkSkillUpdates'
  | 'updateSkill'
  | 'setSkillUpdateMode'
  | 'readSkillEdits'
  | 'saveSkillEdits'
>

const ADOPT_RUN_IDLE_MS = 30_000

export interface ApprovedSkill {
  name: string
  targetId: string
  hash: string
  actor: SkillActivityActor
  validate(): Promise<void>
  prepared?: { folder: string; source: SkillSource }
}

export function placementService(
  state: () => AppState,
  importEnv: () => Promise<NodeJS.ProcessEnv>,
  onChange: (snapshot: SkillUpdatesSnapshot) => void,
  signal?: AbortSignal,
  // Backup commits need the user's git identity, which importEnv lacks; production passes resolveShellEnv.
  backupEnvironment: () => Promise<NodeJS.ProcessEnv> = importEnv
): {
  api: SkillPlacementApi
  approve(input: ApprovedSkill): Promise<void>
  setScopeSkills(scope: TargetScope, names: string[], on: boolean): Promise<PresetResult>
  placeInSpace(spaceId: string, names: string[]): Promise<PresetResult>
  drain(): Promise<void>
} {
  let pending: Promise<unknown> = Promise.allSettled(
    skillTargets(state()).map((target) => cleanSkillStaging(target.skillsDir))
  )
    .then((results) => {
      for (const result of results) {
        if (result.status === 'rejected')
          console.error(t('skills.stagingCleanupFailed'), result.reason)
      }
    })
    .then(() => moveLegacyCodexCopies(paths.skillsLibrary(), skillTargets(state())))
    .catch((error: unknown) => console.error(t('skills.legacyMoveFailed'), error))
  let adoptScan: AdoptCopy[] | undefined
  let adoptIdle: NodeJS.Timeout | undefined
  const forgetAdoptScan = (): void => {
    clearTimeout(adoptIdle)
    adoptScan = undefined
  }
  // A run that stops calling adoptSkill (renderer gone) must not leave its scan for a later single add.
  const restartAdoptIdle = (): void => {
    clearTimeout(adoptIdle)
    adoptIdle = setTimeout(forgetAdoptScan, ADOPT_RUN_IDLE_MS)
    adoptIdle.unref()
  }

  function serial<T>(work: () => Promise<T>, reason?: string): Promise<T> {
    const result = pending.then(async () => {
      signal?.throwIfAborted()
      const value = await work()
      if (reason) await backup.record(reason)
      return value
    })
    pending = result.catch(() => undefined)
    return result
  }
  const targets = (): SkillTarget[] => skillTargets(state())
  const skillsDirs = (): string[] => targets().map((target) => target.skillsDir)
  function targetById(id: string): SkillTarget {
    const target = targets().find((item) => skillTargetId(item) === id)
    if (!target) throw new Error(t('skills.invalidTarget'))
    return target
  }
  const resolve = (id: string): string => targetById(id).skillsDir
  const targetAt = (dir: string): SkillTarget | undefined =>
    targets().find((item) => item.skillsDir === dir)
  const vendorOf = (dir: string): AgentKind => {
    const target = targetAt(dir)
    if (!target) throw new Error(t('skills.invalidTarget'))
    return target.vendor
  }
  const placeOf = (dir: string): SkillActivityPlace | undefined => {
    const target = targetAt(dir)
    return target && skillTargetPlace(state(), target)
  }
  const siblingsOf = (dir: string): SkillTarget[] => {
    const all = targets()
    const target = all.find((item) => item.skillsDir === dir)
    return target ? siblingTargets(target, all) : []
  }
  async function importInputs(
    input: SkillImportInput,
    targetIds: string[] = []
  ): Promise<{ env: NodeJS.ProcessEnv; dirs: string[] }> {
    try {
      return { dirs: [...new Set(targetIds)].map(resolve), env: await importEnv() }
    } catch (error) {
      throw skillImportFailure(input, error)
    }
  }
  const backup = libraryBackup(
    paths.skillsLibrary(),
    backupEnvironment,
    () => targets().map((target) => target.skillsDir),
    runGit,
    signal
  )
  const updates = skillUpdates(
    paths.skillsLibrary(),
    () => targets().map((target) => target.skillsDir),
    importEnv,
    onChange,
    (args, options) => runGit(args, { ...options, signal }),
    signal,
    (name, actor) =>
      backup.record(
        t(actor === 'auto-update' ? 'skillBackup.autoUpdated' : 'skillBackup.updated', { name })
      )
  )
  async function place(
    name: string,
    id: string,
    replace: boolean,
    actor?: SkillActivityActor
  ): ReturnType<typeof placeSkill> {
    const dir = resolve(id)
    const entry = (await readLibraryIndex(paths.skillsLibrary())).skills[name]
    const before = await classifyPlacement(dir, name, entry?.hash, siblingsOf(dir))
    const result = await placeSkill(paths.skillsLibrary(), name, dir, {
      replace,
      agentApproved: actor !== undefined
    })
    if (result.state === 'current') {
      await recordSkillPlacement(paths.skillsLibrary(), name, dir, true)
      updates.forget([name])
      if (before !== 'current' || actor)
        await appendSkillActivity(
          paths.skillsLibrary(),
          name,
          before === 'outdated' || before === 'edited' ? 'updated' : 'turned-on',
          actor,
          placeOf(dir)
        )
    }
    return result
  }
  async function onTargets(
    ids: string[],
    work: (dirs: string[], options: PlacementOptions) => Promise<PresetResult>
  ): Promise<PresetResult> {
    const dirs = ids.map(resolve)
    if (!dirs.length) throw new Error(t('skills.invalidTarget'))
    const names: string[] = []
    const result = await work(dirs, { forget: (name) => names.push(name), siblingsOf, placeOf })
    if (names.length) updates.forget(names)
    return result
  }
  const api: SkillPlacementApi = {
    readSkillBackup: () => serial(backup.read),
    configureSkillBackup: (remote) => serial(() => backup.configure(remote)),
    backUpSkills: () => serial(backup.now),
    restoreSkillBackup: (id) => serial(() => backup.restore(id, updates.reset)),
    tagSkills: (names, tag) =>
      serial(() => tagSkills(paths.skillsLibrary(), names, tag), t('skillBackup.tagged', { tag })),
    renameSkillTag: (tag, replacement) =>
      serial(
        () => renameSkillTag(paths.skillsLibrary(), tag, replacement),
        t('skillBackup.renamedTag', { tag })
      ),
    removeLibrarySkills: (names) =>
      serial(async () => {
        await removeLibrarySkills(
          paths.skillsLibrary(),
          names,
          targets().map((target) => target.skillsDir),
          siblingsOf,
          async () => {
            updates.forgetRemoved(names)
            await backup.record(plural('skillBackup.removed', names.length))
          }
        )
      }),
    exportSkillZip: (names) =>
      serial(() => exportSkillZip(paths.skillsLibrary(), names, paths.downloads(), signal)),
    saveSkillPreset: (preset) =>
      serial(
        () => savePreset(paths.skillsLibrary(), preset),
        t('skillBackup.presetSaved', { name: preset.name })
      ),
    deleteSkillPreset: (id) =>
      serial(() => deletePreset(paths.skillsLibrary(), id), t('skillBackup.presetDeleted')),
    reorderSkillPresets: (ids) =>
      serial(() => reorderPresets(paths.skillsLibrary(), ids), t('skillBackup.presetsReordered')),
    saveSkillFlow: (flow) =>
      serial(
        () => saveSkillFlow(paths.skillsLibrary(), flow),
        t('skillBackup.flowSaved', { name: flow.name })
      ),
    deleteSkillFlow: (id) =>
      serial(() => deleteSkillFlow(paths.skillsLibrary(), id), t('skillBackup.flowDeleted')),
    applySkillPreset: (id, ids, enabled) =>
      serial(() =>
        onTargets(ids, (dirs, options) =>
          applyPreset(paths.skillsLibrary(), id, dirs, enabled, options)
        )
      ),
    placeSkills: (names, ids) =>
      serial(() =>
        onTargets(ids, (dirs, options) =>
          setSkillPlacements(paths.skillsLibrary(), names, dirs, true, options)
        )
      ),
    readSkillUpdates: updates.readSkillUpdates,
    checkSkillUpdates: () => serial(updates.checkSkillUpdates),
    updateSkill: (name) => serial(() => updates.updateSkill(name)),
    setSkillUpdateMode: (mode) => serial(() => updates.setSkillUpdateMode(mode)),
    replaceForeignSkill: (id, key) =>
      serial(() => {
        const { skillsDir, vendor } = targetById(id)
        return replaceForeignSkill(
          paths.skillsLibrary(),
          skillsDir,
          key,
          placeOf,
          vendor,
          siblingsOf(skillsDir)
        )
      }, t('skillBackup.replaced')),
    beginAdoptRun: () =>
      serial(async () => {
        adoptScan = await scanAdoptCopies(skillsDirs(), siblingsOf, vendorOf)
        restartAdoptIdle()
      }),
    endAdoptRun: () => serial(async () => forgetAdoptScan()),
    adoptSkill: (id, key) =>
      serial(() => {
        return adoptSkill(
          paths.skillsLibrary(),
          resolve(id),
          key,
          skillsDirs(),
          siblingsOf,
          placeOf,
          vendorOf,
          adoptScan
        )
      }, t('skillBackup.adopted')).finally(() => {
        if (adoptScan) restartAdoptIdle()
      }),
    readSkillEdits: (name, id) =>
      serial(() => readSkillEdits(paths.skillsLibrary(), name, resolve(id))),
    saveSkillEdits: (name, id) =>
      serial(
        () =>
          saveSkillEdits(
            paths.skillsLibrary(),
            name,
            resolve(id),
            targets().map((target) => target.skillsDir)
          ),
        t('skillBackup.edited', { name })
      ),
    inspectSkillSource: (input) =>
      serial(async () =>
        inspectSkillSource(paths.skillsLibrary(), input, (await importInputs(input)).env, signal)
      ),
    addSkills: (input, names, targetIds) =>
      serial(
        async () => {
          const { dirs, env } = await importInputs(input, targetIds)
          return addSkills(paths.skillsLibrary(), input, names, dirs, env, { placeOf, signal })
        },
        plural('skillBackup.added', names.length, { name: names[0] })
      ),
    placeSkill: (name, id, replace) => serial(() => place(name, id, replace)),
    removeSkill: (name: string, id: string, discardEdit?: boolean) =>
      serial(async () => {
        const dir = resolve(id)
        const siblings = siblingsOf(dir)
        const before = await classifyPlacement(dir, name, undefined, siblings)
        const result = await removeSkill(name, dir, discardEdit, paths.skillsLibrary(), {
          siblings
        })
        if (result.state === 'absent') {
          await recordSkillPlacement(paths.skillsLibrary(), name, dir, false)
          updates.forget([name])
          if (before !== 'absent')
            await appendSkillActivity(
              paths.skillsLibrary(),
              name,
              'turned-off',
              'user',
              placeOf(dir)
            )
        }
        return result
      }),
    refreshSkill: (name: string) =>
      serial(async () => {
        const result = await refreshSkill(
          paths.skillsLibrary(),
          name,
          targets().map((target) => target.skillsDir)
        )
        if (!result.failed.length) updates.forget([name])
        if (result.updated) await appendSkillActivity(paths.skillsLibrary(), name, 'updated')
        return result
      })
  }
  return {
    api,
    approve: (input) =>
      serial(
        async () => {
          await input.validate()
          const dir = resolve(input.targetId)
          const folder = input.prepared?.folder ?? join(paths.skillsLibrary(), input.name)
          if (!(await lstat(folder)).isDirectory()) throw new LocalizedError('skillTools.changed')
          if ((await hashSkillFolder(folder)) !== input.hash)
            throw new LocalizedError('skillTools.changed')
          await input.validate()
          if (input.prepared) {
            await addSkills(
              paths.skillsLibrary(),
              { kind: 'folder', location: folder },
              [input.name],
              [dir],
              {},
              { approved: { source: input.prepared.source, actor: input.actor }, placeOf, signal }
            )
          } else {
            const result = await place(input.name, input.targetId, false, input.actor)
            if (result.state !== 'current') throw new LocalizedError('skillTools.conflict')
          }
        },
        t('skillBackup.approved', { name: input.name })
      ),
    // Only library skills can be copied in or taken out; any other name is counted as skipped.
    setScopeSkills: (scope, names, on) =>
      serial(async () => {
        const known = (await readLibraryIndex(paths.skillsLibrary())).skills
        const managed = names.filter((name) => Object.hasOwn(known, name))
        const ids = targetsIn(targets(), scope)
          .filter((target) => target.vendor !== 'grok')
          .map(skillTargetId)
        const result = await onTargets(ids, (dirs, options) =>
          setSkillPlacements(paths.skillsLibrary(), managed, dirs, on, options)
        )
        return { ...result, skipped: result.skipped + names.length - managed.length }
      }),
    // Every folder the space's agents read skills from, Grok's included.
    placeInSpace: (spaceId, names) =>
      api.placeSkills(names, targetsReadIn(targets(), spaceId).map(skillTargetId)),
    drain: async (): Promise<void> => {
      await pending
    }
  }
}
