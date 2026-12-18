import { messageOf } from '../../shared/errors'
import {
  scopeKey,
  type AgentKind,
  type AppState,
  type LibrarySkill,
  type SkillsScope,
  type SkillsSnapshot
} from '../../shared/types'
import { withFlowKind } from '../../shared/skill-flows'
import { paths } from '../paths'
import { listConfigScopes } from '../config/readers'
import { libraryFolder, readLibraryIndex } from './library-index'
import { readSkillMeta } from './skill-meta'
import { hashSkillFolder } from './content-hash'
import {
  placementPath,
  classifySkillFolder,
  stampedCopies,
  isSameFolder,
  recordedPlacementState,
  linkedCopy
} from './placement-state'
import { siblingTargets, skillTargets, skillTargetId } from './targets'
import { validateSkillName } from './placement'
import { readForeignSkills, readPlainSkills } from './foreign-skills'
import { readSkillPacks } from './pack-scan'
import { treeSize } from './tree'
import { estimateTokens } from '../../shared/skill-tokens'

export async function readSkills(state: AppState): Promise<SkillsSnapshot> {
  const library = paths.skillsLibrary()
  const index = await readLibraryIndex(library)
  const entries = await Promise.all(
    Object.entries(index.skills)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(async ([name, entry]) => {
        const skill: LibrarySkill = {
          name,
          description: '',
          tags: entry.tags,
          source: entry.source,
          addedAt: entry.addedAt
        }
        try {
          validateSkillName(name)
          const folder = await libraryFolder(library, name)
          const meta = await readSkillMeta(folder)
          if (!meta.ok) throw new Error(meta.error)
          skill.description = meta.description
          const size = await treeSize(folder)
          const hash = await hashSkillFolder(folder)
          skill.size = size
          skill.sessionTokens = estimateTokens(name, meta.description)
          return { skill, placements: entry.placements ?? [], hash }
        } catch (error) {
          skill.error = messageOf(error)
          return { skill, placements: entry.placements ?? [], hash: null }
        }
      })
  )
  const skills = entries.map(({ skill }) => skill)
  const known = new Map(entries.map(({ skill, placements }) => [skill.name, placements]))
  const hashes = new Map(
    entries.flatMap(({ skill, hash }) => (hash === null ? [] : [[skill.name, hash] as const]))
  )
  const targets = skillTargets(state)
  const scopes: SkillsScope[] = []
  for (const entry of listConfigScopes(state)) {
    if (entry.scope.kind === 'account') continue
    const scoped = targets.filter((target) => scopeKey(target.scope) === scopeKey(entry.scope))
    scopes.push({
      scope: entry.scope,
      label: entry.label,
      targets: await Promise.all(
        scoped.map(async (target) => {
          const copies = await stampedCopies(target.skillsDir)
          const siblings = siblingTargets(target, scoped)
          const links: Record<string, AgentKind> = {}
          const states = Object.fromEntries(
            await Promise.all(
              [...hashes].map(async ([name, hash]) => {
                const path = await placementPath(target.skillsDir, name, copies)
                const linked = await linkedCopy(path, siblings)
                if (linked) links[name] = linked.vendor
                return [
                  name,
                  await recordedPlacementState(
                    await classifySkillFolder(linked?.folder ?? path, name, hash),
                    target.skillsDir,
                    known.get(name)?.includes(target.skillsDir) ?? false
                  )
                ] as const
              })
            )
          )
          for (const { name, folder } of copies) {
            if (hashes.has(name) || Object.hasOwn(states, name)) continue
            const state = await classifySkillFolder(folder, name)
            if (state === 'current' || state === 'edited') states[name] = state
          }
          return {
            id: skillTargetId(target),
            vendor: target.vendor,
            skillsDir: target.skillsDir,
            states,
            links,
            ...(await readForeignSkills(target.skillsDir, target.vendor, states, copies, siblings)),
            legacy:
              target.legacyDir && !(await isSameFolder(target.legacyDir, target.skillsDir))
                ? await readPlainSkills(target.legacyDir)
                : []
          }
        })
      )
    })
  }
  const { packs, errors: packErrors } = await readSkillPacks({
    claude: paths.claudeBase(),
    agents: paths.agentsBase(),
    library
  }).catch((error: unknown) => ({ packs: [], errors: [messageOf(error)] }))
  return {
    skills,
    scopes,
    presets: index.presets ?? [],
    skillFlows: (index.skillFlows ?? []).map(withFlowKind),
    packs,
    packErrors
  }
}
