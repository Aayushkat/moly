import type { Platform } from './platform'

/** What a system can run beyond the shared core: strict homes and self-update are macOS-only. */
export interface PlatformSupport {
  strictHome: boolean
  selfUpdate: boolean
}

export function platformSupport(platform: Platform): PlatformSupport {
  const mac = platform === 'mac'
  return { strictHome: mac, selfUpdate: mac }
}
