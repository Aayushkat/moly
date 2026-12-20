import type { SpaceLookValue } from '../shared/space-look'
import { DEFAULT_SPACE_ICON, firstSpaceColor, SPACE_NAME_MAX_CHARS } from '../shared/space-look'
import { basename } from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  BUILT_IN_SPACE_SLUG,
  EMPTY_IDENTITY,
  PROJECT_NAME_MAX_CHARS,
  type AppState,
  type Project,
  type Space
} from '../shared/types'
import { APP_LANGUAGES, type AppLanguage } from '../shared/app-language'
import { t, tIn } from '../renderer/src/strings/t'
import { projectMovable, sidebarItems } from '../shared/sidebar-order'
import { byId } from '../shared/by-id'
import { projectSlug, firstFree, slugOrHash } from './git'

export function slugifySpace(name: string, existing: string[]): string {
  return firstFree(slugOrHash(name, 'space', 30), existing, 30)
}

function spaceNameTaken(
  spaces: readonly Pick<Space, 'id' | 'name'>[],
  name: string,
  except: string | undefined
): boolean {
  const wanted = name.normalize('NFC').toLowerCase()
  return spaces.some(
    (space) => space.id !== except && space.name.normalize('NFC').toLowerCase() === wanted
  )
}

function readableName(name: string, max: number, invalid: string, unreadable: string): string {
  const trimmed = name.normalize('NFC').trim()
  if (!trimmed || trimmed.length > max) throw new Error(invalid)
  if (
    !trimmed.replace(/[\p{White_Space}\p{Default_Ignorable_Code_Point}\p{Cc}\u2800]/gu, '') ||
    /\p{Bidi_Control}/u.test(trimmed)
  )
    throw new Error(unreadable)
  return trimmed
}

function spaceName(state: AppState, name: string, except?: string): string {
  const trimmed = readableName(
    name,
    SPACE_NAME_MAX_CHARS,
    t('space.invalidName'),
    t('space.unreadableName')
  )
  if (spaceNameTaken(state.spaces, trimmed, except)) throw new Error(t('space.duplicateName'))
  return trimmed
}

export function createSpace(draft: AppState, name: string, look?: SpaceLookValue): Space {
  const trimmed = spaceName(draft, name)
  const space: Space = {
    id: randomUUID(),
    name: trimmed,
    slug: slugifySpace(trimmed, [BUILT_IN_SPACE_SLUG, ...draft.spaces.map((space) => space.slug)]),
    color: look?.color ?? firstSpaceColor(draft.spaces),
    icon: look?.icon ?? DEFAULT_SPACE_ICON,
    hidden: false,
    permissionPolicy: 'full',
    identity: structuredClone(EMPTY_IDENTITY),
    mcpServerIds: [],
    plugins: { enabled: [], disabled: [] },
    strictMode: false,
    configMode: 'shared',
    ownConfigDir: null,
    jiraFilter: null
  }
  draft.spaces.forEach((space) => {
    space.hidden = false
  })
  draft.spaces.push(space)
  return space
}

export function renameSpace(draft: AppState, spaceId: string, name: string): void {
  const space = byId(draft.spaces, spaceId, 'space')
  space.name = spaceName(draft, name, spaceId)
}

// Only the shown name changes: the slug, folder, worktrees and sessions stay keyed to the same project.
export function renameProject(draft: AppState, projectId: string, name: string): void {
  const project = byId(draft.projects, projectId, 'project')
  project.name = readableName(
    name,
    PROJECT_NAME_MAX_CHARS,
    t('project.renameInvalid', { max: PROJECT_NAME_MAX_CHARS }),
    t('project.renameUnreadable')
  )
}

function defaultSpaceName(language: AppLanguage): string {
  return tIn(language, 'space.defaultName')
}

// The built-in space's name is stored in the language Moly had when the profile was made. A name
// that is the default one in some language counts as never renamed, so it shows the default name of
// the language in use; a name the author typed differently, even only in case, is theirs and stays.
// A name another space already holds is left to that space.
export function builtInSpaceRename(
  spaces: readonly Pick<Space, 'id' | 'slug' | 'name'>[],
  language: AppLanguage
): { id: string; name: string } | null {
  const space = spaces.find((candidate) => candidate.slug === BUILT_IN_SPACE_SLUG)
  if (space === undefined) return null
  const name = defaultSpaceName(language)
  if (space.name === name) return null
  if (!APP_LANGUAGES.some((of) => defaultSpaceName(of) === space.name)) return null
  if (spaceNameTaken(spaces, name, space.id)) return null
  return { id: space.id, name }
}

export function moveProject(draft: AppState, projectId: string, spaceId: string): void {
  const project = byId(draft.projects, projectId, 'project')
  byId(draft.spaces, spaceId, 'space')
  if (!projectMovable(draft, projectId)) throw new Error(t('space.moveRefused'))
  if (project.spaceId === spaceId) return
  project.slug = projectSlug(
    project.slug,
    draft.projects.filter((other) => other.spaceId === spaceId).map((other) => other.slug)
  )
  const siblings = sidebarItems(draft.projects.filter((other) => other.spaceId === spaceId))
  siblings.forEach((other, index) => {
    other.sidebarOrder = index
  })
  project.sidebarOrder = siblings.length
  project.spaceId = spaceId
}

export function existingProject(
  state: AppState,
  repoPath: string,
  spaceId: string
): Project | undefined {
  byId(state.spaces, spaceId, 'space')
  const existing = state.projects.find((project) => project.repoPath === repoPath)
  if (existing && existing.spaceId !== spaceId) {
    throw new Error(
      t('errors.projectInOtherSpace', { space: byId(state.spaces, existing.spaceId, 'space').name })
    )
  }
  return existing
}

export function addProject(draft: AppState, repoPath: string, spaceId: string): Project {
  const existing = existingProject(draft, repoPath, spaceId)
  if (existing) return existing
  const name = basename(repoPath)
  const project: Project = {
    id: randomUUID(),
    spaceId,
    name,
    repoPath,
    secrets: [],
    overrides: {},
    slug: projectSlug(
      name,
      draft.projects.filter((project) => project.spaceId === spaceId).map((project) => project.slug)
    )
  }
  draft.projects.push(project)
  return project
}
