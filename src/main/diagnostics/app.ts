import { app, screen } from 'electron'
import { arch, release, tmpdir, totalmem, version } from 'node:os'
import { t } from '../../renderer/src/strings/t'
import { messageOf } from '../../shared/errors'
import { agentEnv, findCliOnPath, findGitBashOnPath, readCliVersion } from '../agents/adapters'
import { normaliseEnvNames } from '../env/env-names'
import { shimFileNames } from '../finish/git-hooks'
import { paths } from '../paths'
import { platform } from '../platform'
import { systemLocale } from '../system-locale'
import { RUNNING_BUILD, RUNNING_COMMIT } from '../written-by'
import type { CollectDeps } from './collect'
import { missingProgram, type ProgramFact } from './facts'

const pathOf = (env: NodeJS.ProcessEnv): string => normaliseEnvNames(env, platform)['PATH'] ?? ''

/** The program as Moly itself would find and probe it, or the message it would show. */
async function findProgram(
  name: ProgramFact['name'],
  env: NodeJS.ProcessEnv
): Promise<ProgramFact> {
  const pathValue = pathOf(env)
  const cli = await findCliOnPath(name, pathValue)
  if (cli === null) return missingProgram(name, t('errors.notFoundOnPath', { bin: name }))
  const found = { name, ...cli }
  try {
    return {
      ...found,
      version: await readCliVersion(name, cli, agentEnv(env, pathValue)),
      error: null
    }
  } catch (error) {
    return { ...found, version: null, error: messageOf(error) }
  }
}

async function findGitBash(
  env: NodeJS.ProcessEnv
): Promise<{ bash: string | null; error: string | null }> {
  if (platform === 'mac') return { bash: null, error: null }
  const found = await findGitBashOnPath(pathOf(env))
  return found === null
    ? { bash: null, error: t('errors.gitBashMissing') }
    : { bash: found.bash, error: null }
}

/** What exportDiagnostics reads in the running app. */
export function appDiagnosticsDeps(
  resolveEnv: () => Promise<NodeJS.ProcessEnv>
): CollectDeps & { downloads: string; tempDir: string } {
  return {
    platform,
    build: {
      version: app.getVersion(),
      builtAt: RUNNING_BUILD.builtAt,
      commit: RUNNING_COMMIT,
      packaged: app.isPackaged,
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node
    },
    system: () => ({
      osVersion: `${version()} ${release()}`,
      arch: arch(),
      locale: systemLocale(),
      memoryMb: Math.round(totalmem() / 2 ** 20),
      displays: screen.getAllDisplays().map(({ size, scaleFactor }) => ({
        width: size.width,
        height: size.height,
        scale: scaleFactor
      })),
      executable: process.execPath,
      userData: paths.userData(),
      molyHome: paths.molyHome(),
      worktreeRoot: paths.worktreeRoot()
    }),
    resolveEnv,
    findProgram,
    findGitBash,
    shimsDir: paths.shimsDir(),
    shimNames: shimFileNames(platform),
    userData: paths.userData(),
    now: () => new Date(),
    downloads: paths.downloads(),
    tempDir: tmpdir()
  }
}
