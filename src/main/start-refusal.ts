import { t } from '../renderer/src/strings/t'

export interface StartRefusal {
  message: string
  link: { label: string; url: string } | null
}

const GIT_FOR_WINDOWS_URL = 'https://git-scm.com/download/win'

/** Why Moly cannot start on this system, or null when it can. */
export function startRefusal(o: {
  supported: boolean
  gitBashMissing: boolean
}): StartRefusal | null {
  if (!o.supported) return { message: t('errors.start.unsupportedSystem'), link: null }
  if (o.gitBashMissing) {
    return {
      message: t('errors.start.gitForWindowsMissing'),
      link: { label: t('errors.start.getGit'), url: GIT_FOR_WINDOWS_URL }
    }
  }
  return null
}
