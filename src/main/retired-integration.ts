import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { AppState } from '../shared/types'
import { t } from '../renderer/src/strings/t'
import { deleteSecret } from './secrets/owned'

export function dropRetiredIntegration(state: AppState): void {
  Reflect.deleteProperty(state.settings, 'telegram')
  for (const space of state.spaces) Reflect.deleteProperty(space, 'telegram')
}

export function dropRetiredRoles(state: AppState): void {
  for (const space of state.spaces) Reflect.deleteProperty(space, 'roles')
  for (const session of state.sessions) Reflect.deleteProperty(session, 'roleId')
}

export async function cleanRetiredSecret(userData: string): Promise<void> {
  const marker = join(userData, 'telegram-token-removed')
  if (existsSync(marker)) return
  try {
    await deleteSecret('molylab:telegram:bot', 'token')
    await writeFile(marker, '', { mode: 0o600 })
  } catch (error) {
    throw new Error(t('errors.retiredSecretCleanupFailed'), { cause: error })
  }
}
