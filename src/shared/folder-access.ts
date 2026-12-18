import type { WatchedService } from './types'

export type ProtectedFolder = 'Desktop' | 'Documents' | 'Downloads'

const FOLDER_OF_SERVICE: Readonly<Record<WatchedService, ProtectedFolder | null>> = {
  SystemPolicyDesktopFolder: 'Desktop',
  SystemPolicyDocumentsFolder: 'Documents',
  SystemPolicyDownloadsFolder: 'Downloads',
  SystemPolicyAllFiles: null
}

export function isWatched(service: string): service is WatchedService {
  return Object.hasOwn(FOLDER_OF_SERVICE, service)
}

/** null for Full Disk Access, which guards no single folder and which macOS never asks for. */
export function folderOf(service: WatchedService): ProtectedFolder | null {
  return FOLDER_OF_SERVICE[service]
}
