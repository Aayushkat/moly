export type Platform = 'mac' | 'windows'

/** Maps Node's `process.platform`; null for a system Moly does not support. */
export function detectPlatform(nodePlatform: string): Platform | null {
  if (nodePlatform === 'darwin') return 'mac'
  if (nodePlatform === 'win32') return 'windows'
  return null
}

function isPlatform(value: unknown): value is Platform {
  return value === 'mac' || value === 'windows'
}

/** The platform one window draws for: `forced` (a test override) when it names a platform, else `actual`. */
export function rendererPlatform(actual: Platform, forced: string | undefined): Platform {
  return isPlatform(forced) ? forced : actual
}

const PLATFORM_ARG = '--moly-platform='

export function platformArg(platform: Platform): string {
  return `${PLATFORM_ARG}${platform}`
}

export function platformFromArgv(argv: readonly string[]): Platform | null {
  const value = argv.find((arg) => arg.startsWith(PLATFORM_ARG))?.slice(PLATFORM_ARG.length)
  return isPlatform(value) ? value : null
}
