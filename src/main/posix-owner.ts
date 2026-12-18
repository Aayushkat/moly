import type { Platform } from '../shared/platform'

// Windows has no owner uid and no mode bits, so these checks pass there. The folders they guard sit in the
// user's profile, whose ACL already limits them to that user.

export function ownedByUser(stat: { uid: number }, platform: Platform): boolean {
  return platform === 'windows' || stat.uid === process.getuid?.()
}

export function hasModeBits(platform: Platform): boolean {
  return platform === 'mac'
}
