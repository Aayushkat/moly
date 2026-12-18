import { detectPlatform, type Platform } from '../shared/platform'

// The one read of the operating system in main. Decisions take a Platform argument instead of importing this.
const detected = detectPlatform(process.platform)

/** False on Linux and any other system Moly does not support. */
export const systemSupported: boolean = detected !== null

/** The system Moly runs on; an unsupported system keeps the macOS code paths. */
export const platform: Platform = detected ?? 'mac'
