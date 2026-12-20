// @ts-check
// Finds what in an app bundle carries its own code signature. Reads only the first bytes of each
// file; nothing is started or loaded.
import { lstat, open, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { isBundle } from './mac-sign-core.mjs'
import { isMachO } from './windows-bundle.mjs'

/**
 * Every Mach-O file and every .app and .framework bundle under `root`, from it, with / between
 * parts. Links are not followed: what they point to is found where it lies.
 * @param {string} root
 * @param {string} [prefix]
 * @returns {Promise<string[]>}
 */
export async function signables(root, prefix = '') {
  /** @type {string[]} */
  const found = []
  for (const name of await readdir(join(root, prefix))) {
    const path = prefix ? `${prefix}/${name}` : name
    const entry = await lstat(join(root, path))
    if (entry.isDirectory()) {
      found.push(...(await signables(root, path)))
      if (isBundle(name)) found.push(path)
    } else if (entry.isFile() && isMachO(await head(join(root, path)))) found.push(path)
  }
  return found
}

/** @param {string} file */
async function head(file) {
  const handle = await open(file, 'r')
  try {
    const bytes = new Uint8Array(4)
    const { bytesRead } = await handle.read(bytes, 0, 4, 0)
    return bytes.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}
