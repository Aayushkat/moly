import type { AppState } from '../types'
import { isWebUrl } from '../web-url'

// A guess from the path alone: markup, styles and page assets show in the preview, and so does
// script code outside back-end folders. Tests, config and files at the repository root do not.
const SHOWN_EXTENSIONS =
  /\.(tsx|jsx|vue|svelte|astro|html?|css|scss|sass|less|styl|svg|png|jpe?g|gif|webp|avif|ico|woff2?)$/i
const SCRIPT = /\.[cm]?[jt]s$/i
const NOT_SHOWN = /(^|\/)(tests?|__tests__|e2e)\/|\.(test|spec)\.[^/]+$|\.config\.[^/]+$|\.d\.ts$/i
const BACK_END_FOLDERS = new Set(['server', 'backend', 'main', 'migrations', 'scripts'])

export function showsInPreview(path: string): boolean {
  if (NOT_SHOWN.test(path)) return false
  if (SHOWN_EXTENSIONS.test(path)) return true
  const folders = path.split('/').slice(0, -1)
  return (
    SCRIPT.test(path) &&
    folders.length > 0 &&
    !folders.some((folder) => BACK_END_FOLDERS.has(folder))
  )
}

// The web page last saved in the preview of any of the project's sessions.
export function projectPreviewAddress(state: AppState, projectId: string): string | null {
  const taskIds = new Set(
    state.tasks.filter((task) => task.projectId === projectId).map(({ id }) => id)
  )
  const saved = state.sessions
    .filter(({ taskId, preview }) => taskIds.has(taskId) && preview?.url && isWebUrl(preview.url))
    .sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt))[0]
  return saved?.preview?.url ?? null
}
