import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, link, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { t } from '../../renderer/src/strings/t'
import { messageOf } from '../../shared/errors'
import { hasCode } from '../errno'
import { writeSkillZip } from '../skills/sources/zip-write'
import { collectFacts, type CollectDeps } from './collect'
import { diagnosticEntries } from './facts'

const FOLDER = 'moly-lab-diagnostics'

const twoDigits = (value: number): string => String(value).padStart(2, '0')

function zipName(at: Date): string {
  const day = `${at.getFullYear()}${twoDigits(at.getMonth() + 1)}${twoDigits(at.getDate())}`
  const time = `${twoDigits(at.getHours())}${twoDigits(at.getMinutes())}${twoDigits(at.getSeconds())}`
  return `${FOLDER}-${day}-${time}.zip`
}

// The partial zip takes its name by a hard link, which unlike rename fails on a taken name, so an export in the
// same second never replaces a zip. Where links are not supported (exFAT, FAT32, some shares) an exclusive
// copy does the same; a copy that fails midway is removed.
async function claimName(partial: string, name: string): Promise<boolean> {
  try {
    await link(partial, name)
    return true
  } catch (error) {
    if (hasCode(error, 'EEXIST')) return false
  }
  try {
    await copyFile(partial, name, constants.COPYFILE_EXCL)
    return true
  } catch (error) {
    if (hasCode(error, 'EEXIST')) return false
    await rm(name, { force: true })
    throw error
  }
}

async function keepUnderFreeName(partial: string, archive: string): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    const name = attempt === 1 ? archive : archive.replace(/\.zip$/, `-${attempt}.zip`)
    if (await claimName(partial, name)) return name
  }
}

/** Writes the diagnostics zip into `downloads` and returns its path; a half-written zip is never left. */
export async function exportDiagnostics(
  deps: CollectDeps & { downloads: string; tempDir: string }
): Promise<string> {
  const partial = join(deps.downloads, `.${FOLDER}-${randomUUID()}.partial`)
  let work: string | null = null
  try {
    const facts = await collectFacts(deps)
    work = await mkdtemp(join(deps.tempDir, `${FOLDER}-`))
    for (const { name, text } of diagnosticEntries(facts)) {
      const file = join(work, FOLDER, name)
      await mkdir(dirname(file), { recursive: true, mode: 0o700 })
      await writeFile(file, text, { flag: 'wx', mode: 0o600 })
    }
    await writeSkillZip(partial, work, [FOLDER])
    return await keepUnderFreeName(
      partial,
      join(deps.downloads, zipName(new Date(facts.createdAt)))
    )
  } catch (error) {
    throw new Error(t('diagnostics.failed', { folder: deps.downloads, reason: messageOf(error) }), {
      cause: error
    })
  } finally {
    await rm(partial, { force: true })
    if (work !== null) await rm(work, { recursive: true, force: true })
  }
}
