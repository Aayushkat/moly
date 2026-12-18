import { isRecord } from '../../shared/record'
import { readPackageJson, unreadable } from './project-setup'

// Moly Lab's build.appId from its package.json. The installed app carries no build field to read it
// from, so it is written here; a test pins it to package.json. A fork that keeps it counts as Moly
// Lab's own source too, which is acceptable: self-update is turned on by hand.
const MOLYLAB_APP_ID = 'dev.molylab.app'

export function isMolyLabSource(packageJson: unknown): boolean {
  return (
    isRecord(packageJson) &&
    isRecord(packageJson.build) &&
    packageJson.build.appId === MOLYLAB_APP_ID
  )
}

export async function readIsMolyLabSource(repoPath: string): Promise<boolean> {
  return isMolyLabSource(await readPackageJson(repoPath).catch(unreadable))
}
