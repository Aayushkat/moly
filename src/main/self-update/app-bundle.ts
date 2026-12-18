import { join, resolve, sep } from 'node:path'

export const APP_BUNDLE = 'Moly Lab.app'
export const APP_EXECUTABLE = join('Contents', 'MacOS', 'Moly Lab')

// The app bundle holding the running executable.
export function installedApp(execPath: string): string {
  return resolve(execPath, ...APP_EXECUTABLE.split(sep).map(() => '..'))
}
