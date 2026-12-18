import { appendSkillActivity } from './activity'
import { messageOf } from '../../shared/errors'
import { lstat, mkdir, readdir, realpath, rename, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { z } from 'zod'
import type {
  SkillBackupSnapshot,
  SkillBackupVersion,
  SkillRestoreResult
} from '../../shared/types'
import { t } from '../../renderer/src/strings/t'
import { paths } from '../paths'
import { platform } from '../platform'
import { cpTree, walk } from '../config/fs-safe'
import { codeOf, unlessCode } from '../errno'
import { hasGitName, isGitName, within } from '../path-check'
import { checkBackupNames, checkBackupPath, UnsupportedBackupName } from './backup-names'
import { readLibraryIndex, writeLibraryIndex, type LibraryIndex } from './library-index'
import { refreshSkill, trash, untrash, validateSkillName } from './placement'
import { removeTree, withTempDir } from './tree'
import { classifySkillFolder, stampedCopies } from './placement-state'
import {
  gitStderr,
  parseSkillGitUrl,
  runGit,
  skillGitEnv,
  type GitSkillRunner
} from './sources/git'
import { splitLines } from '../../shared/lines'

const branch = 'refs/heads/main'
const versionFormat = '--format=%H%x09%cI%x09%s'
const versionMessageSchema = z.object({ count: z.number(), reason: z.string() })
const excludedSchema = z.array(z.object({ name: z.string(), message: z.string() }))

function parseVersions(lines: string): SkillBackupVersion[] {
  return splitLines(lines)
    .filter(Boolean)
    .map((line) => {
      const [id, time, message] = line.split('\t')
      let value: unknown
      try {
        value = JSON.parse(message)
      } catch (error) {
        throw new Error(t('skillBackup.invalidVersion'), { cause: error })
      }
      const parsed = versionMessageSchema.safeParse(value)
      if (!id || !time || !parsed.success) throw new Error(t('skillBackup.invalidVersion'))
      return { id, time, ...parsed.data }
    })
}

export function checkVersionEntries(entries: string[]): void {
  if (!entries.some((entry) => entry.endsWith('\t.library.json')))
    throw new Error(t('skillBackup.invalidVersion'))
  for (const line of entries) {
    const match = /^(100644|100755|120000) blob ([0-9a-f]{40})\t([\s\S]+)$/.exec(line)
    if (!match) throw new Error(t('skillBackup.unsafe'))
    const path = match[3]
    checkBackupPath(path)
    if (
      path !== '.library.json' &&
      (!path.includes('/') ||
        path.split('/').some((p) => !p || p === '.' || p === '..' || isGitName(p)))
    )
      throw new Error(t('skillBackup.unsafe'))
  }
}

async function checkSkillFolder(folder: string): Promise<void> {
  if (!(await lstat(folder)).isDirectory()) throw new Error(t('skillBackup.unsafe'))
  const root = await realpath(folder)
  for (const entry of await walk(folder, { maxDepth: Infinity })) {
    if (
      hasGitName(relative(folder, entry.path)) ||
      (entry.type === 'symlink' && !within(await realpath(entry.path), root))
    )
      throw new Error(t('skillBackup.unsafe'))
  }
}

export function libraryBackup(
  library: string,
  environment: () => Promise<NodeJS.ProcessEnv>,
  targets: () => string[],
  run: GitSkillRunner = runGit,
  signal?: AbortSignal
): {
  read(): Promise<SkillBackupSnapshot>
  configure(remote: string): Promise<void>
  record(reason: string): Promise<void>
  now(): Promise<void>
  restore(id: string, afterChange?: () => void | Promise<void>): Promise<SkillRestoreResult>
} {
  async function git(args: string[], extra: NodeJS.ProcessEnv = {}): Promise<string> {
    try {
      return (
        await run(['--literal-pathspecs', '-c', 'core.hooksPath=/dev/null', ...args], {
          cwd: library,
          env: {
            ...skillGitEnv(await environment(), platform, paths.noPrompt()),
            GIT_DIR: join(library, '.git'),
            GIT_WORK_TREE: library,
            ...extra
          },
          timeout: 30000,
          signal
        })
      ).trimEnd()
    } catch (error) {
      const invalid =
        args[0] === 'add' ? /^error: invalid path '(.*)'/m.exec(gitStderr(error))?.[1] : undefined
      if (invalid !== undefined)
        throw new UnsupportedBackupName(t('skillBackup.unsupportedName', { path: invalid }))
      // eslint-disable-next-line preserve-caught-error -- Git failures can contain credentials.
      throw new Error(t('skillBackup.failed'))
    }
  }
  async function checkRoot(): Promise<void> {
    const info = await unlessCode('ENOENT', null, lstat(library))
    if (info && !info.isDirectory()) throw new Error(t('skillBackup.unsafe'))
  }
  async function backupState(): Promise<'none' | 'pending' | 'enabled'> {
    await checkRoot()
    const info = await unlessCode('ENOENT', null, lstat(join(library, '.git')))
    if (!info) return 'none'
    if (!info.isDirectory() || !(await lstat(join(library, '.git/config'))).isFile())
      throw new Error(t('skillBackup.unsafe'))
    const config = splitLines(await git(['config', '--local', '--list']))
    if (config.includes('molylab.backup=true')) return 'enabled'
    return config.includes('molylab.backup=false') ? 'pending' : 'none'
  }
  async function head(): Promise<string> {
    return git(['for-each-ref', '--format=%(objectname)', branch])
  }
  async function read(): Promise<SkillBackupSnapshot> {
    const state = await backupState()
    if (state === 'none')
      return { remote: null, lastBackup: null, pushError: null, versions: [], excluded: [] }
    const { index, excluded } = await portableIndex()
    const savedConfig = await git([
      'config',
      '--local',
      '--default',
      '[]',
      '--get',
      'molylab.excluded'
    ])
    let saved: unknown
    try {
      saved = JSON.parse(savedConfig)
    } catch (error) {
      throw new Error(t('skillBackup.failed'), { cause: error })
    }
    const parsed = excludedSchema.safeParse(saved)
    if (!parsed.success) throw new Error(t('skillBackup.failed'))
    for (const item of parsed.data) {
      if (Object.hasOwn(index.skills, item.name)) excluded.push(item)
    }
    const remote =
      state === 'enabled' ? await git(['config', '--local', '--get', 'remote.origin.url']) : null
    const current = await head()
    const lines = current ? await git(['log', versionFormat, branch]) : ''
    const versions = parseVersions(lines)
    return {
      excluded,
      remote,
      pushError:
        (await git(['config', '--local', '--default', 'false', '--get', 'molylab.pushFailed'])) ===
        'true'
          ? t('skillBackup.pushFailed')
          : null,
      versions,
      lastBackup: (await git(['config', '--local', '--get', 'molylab.lastBackup'])) || null
    }
  }
  async function push(): Promise<void> {
    try {
      await git(['push', 'origin', `${branch}:${branch}`])
    } catch (error) {
      throw new Error(t('skillBackup.pushFailed'), { cause: error })
    }
    await git(['config', '--local', 'molylab.lastBackup', new Date().toISOString()])
    await git(['config', '--local', 'molylab.pushFailed', 'false'])
  }
  async function stagePath(name: string, extra: NodeJS.ProcessEnv): Promise<void> {
    await git(['add', '--all', '--force', '--', name], { ...extra, LC_ALL: 'C' })
  }

  async function portableIndex(): Promise<{
    index: LibraryIndex
    excluded: SkillBackupSnapshot['excluded']
  }> {
    const index = await readLibraryIndex(library)
    const excluded: SkillBackupSnapshot['excluded'] = []
    for (const name of Object.keys(index.skills)) {
      validateSkillName(name)
      try {
        await checkBackupNames(join(library, name))
      } catch (error) {
        if (!(error instanceof UnsupportedBackupName)) throw error
        excluded.push({ name, message: error.message })
        delete index.skills[name]
      }
    }
    return { index, excluded }
  }
  async function stageLibrary(
    stage: string,
    extra: NodeJS.ProcessEnv
  ): Promise<{ count: number; excluded: SkillBackupSnapshot['excluded'] }> {
    const { index } = await portableIndex()
    const excluded: SkillBackupSnapshot['excluded'] = []
    const skills = Object.fromEntries(
      Object.entries(index.skills).map(([name, entry]) => [
        name,
        { source: entry.source, hash: entry.hash, tags: entry.tags, addedAt: entry.addedAt }
      ])
    )
    for (const name of Object.keys(skills)) {
      const source = join(library, name)
      await checkSkillFolder(source)
      const copied = await cpTree(source, join(stage, name))
      if (copied.skipped.length) throw new Error(t('skillBackup.unsafe'))
    }
    const writeIndex = (): Promise<void> =>
      writeFile(
        join(stage, '.library.json'),
        JSON.stringify({
          version: 1,
          skills,
          presets: index.presets ?? [],
          ...(index.skillFlows ? { skillFlows: index.skillFlows } : {})
        }) + '\n'
      )
    await writeIndex()
    try {
      await stagePath('.', extra)
    } catch (error) {
      if (!(error instanceof UnsupportedBackupName)) throw error
      for (const name of Object.keys(skills)) {
        try {
          await stagePath(name, extra)
        } catch (error) {
          if (!(error instanceof UnsupportedBackupName)) throw error
          excluded.push({ name, message: error.message })
          delete skills[name]
        }
      }
      await writeIndex()
      await git(['add', '--force', '--', '.library.json'], extra)
    }
    return { count: Object.keys(skills).length, excluded }
  }
  async function record(
    reason: string,
    { force = false, requirePush = false, allowPending = false } = {}
  ): Promise<void> {
    const state = await backupState()
    if (state === 'none' || (!force && !allowPending && state !== 'enabled')) return
    await withTempDir(tmpdir(), 'moly-backup-', async (temp) => {
      const stage = join(temp, 'library')
      await mkdir(stage)
      const extra = { GIT_INDEX_FILE: join(temp, 'index'), GIT_WORK_TREE: stage }
      await git(['read-tree', '--empty'], extra)
      const { count, excluded } = await stageLibrary(stage, extra)
      await git(['config', '--local', 'molylab.excluded', JSON.stringify(excluded)])
      const tree = await git(['write-tree'], extra)
      const previous = await head()
      const changed = !previous || tree !== (await git(['rev-parse', `${previous}^{tree}`]))
      if (changed || force) {
        const id = await git([
          'commit-tree',
          tree,
          ...(previous ? ['-p', previous] : []),
          '-m',
          JSON.stringify({ count, reason })
        ])
        await git(['update-ref', branch, id, previous || '0'.repeat(40)])
        if (state !== 'enabled') return
        try {
          await push()
        } catch (error) {
          // Automatic records keep local history available when the remote is unreachable.
          if (requirePush) throw error
          await git(['config', '--local', 'molylab.pushFailed', 'true'])
        }
      }
    })
  }
  async function configure(remote: string): Promise<void> {
    let parsed: ReturnType<typeof parseSkillGitUrl>
    try {
      parsed = parseSkillGitUrl(remote)
    } catch {
      throw new Error(t('skillBackup.invalidRemote'))
    }
    if (parsed.rest || /[?#]/.test(remote)) throw new Error(t('skillBackup.invalidRemote'))
    const state = await backupState()
    await mkdir(library, { recursive: true })
    if (state === 'none') {
      if ((await readdir(library)).includes('.git')) throw new Error(t('skillBackup.existingRepo'))
      await git(['init', '--initial-branch=main', '--object-format=sha1'])
      await git(['config', '--local', 'molylab.lastBackup', ''])
    }
    await git(['config', '--local', 'molylab.backup', 'false'])
    await git(['config', '--local', 'remote.origin.url', remote])
    if (!(await head())) await record(t('skillBackup.enabled'), { force: true })
    if (!(await git(['config', '--local', '--get', 'molylab.lastBackup']))) {
      let refs: string
      try {
        refs = await git(['ls-remote', '--heads', 'origin', branch])
        if (refs) await git(['fetch', '--no-tags', 'origin', branch])
      } catch (error) {
        throw new Error(t('skillBackup.setupFailed'), { cause: error })
      }
      if (refs) {
        if (
          (await git(['ls-tree', '--name-only', 'FETCH_HEAD', '--', '.library.json'])) !==
          '.library.json'
        )
          throw new Error(t('skillBackup.remoteNotBackup'))
        parseVersions(await git(['log', versionFormat, 'FETCH_HEAD']))
        await git(['update-ref', branch, await git(['rev-parse', 'FETCH_HEAD'])])
      }
    }
    await record(t('skillBackup.enabled'), { allowPending: true })
    try {
      await push()
    } catch (error) {
      throw new Error(t('skillBackup.setupFailed'), { cause: error })
    }
    await git(['config', '--local', 'molylab.backup', 'true'])
  }
  async function restore(
    id: string,
    afterChange?: () => void | Promise<void>
  ): Promise<SkillRestoreResult> {
    const snapshot = await read()
    if (!snapshot.versions.some((item) => item.id === id))
      throw new Error(t('skillBackup.invalidVersion'))
    await record(t('skillBackup.beforeRestore'), { force: true })
    const excluded = new Set((await read()).excluded.map((s) => s.name))
    return withTempDir(library, '.restore-', async (stage) => {
      for (const entry of await readdir(library, { withFileTypes: true })) {
        const path = join(library, entry.name)
        if (entry.isDirectory() && entry.name.startsWith('.restore-') && path !== stage)
          await removeTree(path)
      }
      const entries = (await git(['ls-tree', '-r', '-z', id])).split('\0').filter(Boolean)
      checkVersionEntries(entries)
      const extra = { GIT_INDEX_FILE: join(stage, '.restore-index') }
      await git(['read-tree', id], extra)
      await git(['checkout-index', '--all', `--prefix=${stage}/`], extra)
      const restored = await readLibraryIndex(stage)
      const current = await readLibraryIndex(library)
      const restoredNames = Object.keys(restored.skills).filter((name) => !excluded.has(name))
      for (const name of restoredNames) {
        validateSkillName(name)
        await checkSkillFolder(join(stage, name))
        restored.skills[name].placements = current.skills[name]?.placements ?? []
      }
      restored.updateMode = current.updateMode
      for (const name of excluded) restored.skills[name] = current.skills[name]
      const moved: { name: string; previous: string }[] = []
      const installed: string[] = []
      try {
        for (const name of new Set([
          ...Object.keys(current.skills),
          ...Object.keys(restored.skills)
        ])) {
          if (excluded.has(name)) continue
          validateSkillName(name)
          const path = join(library, name)
          const info = await unlessCode('ENOENT', null, lstat(path))
          if (info) {
            if (!info.isDirectory()) throw new Error(t('skillBackup.unsafe'))
            moved.push({ name, previous: await trash(path, library) })
          }
        }
        for (const name of restoredNames) {
          await rename(join(stage, name), join(library, name))
          installed.push(name)
        }
        await writeLibraryIndex(library, restored)
      } catch (error) {
        const failures: string[] = []
        const rollback = async (path: string, work: () => Promise<void>): Promise<void> => {
          try {
            await work()
          } catch (failure) {
            failures.push(`${path}: ${messageOf(failure)}`)
          }
        }
        for (const name of installed) {
          const path = join(library, name)
          await rollback(path, () => removeTree(path))
        }
        for (const item of moved) {
          const path = join(library, item.name)
          await rollback(path, () => untrash(item.previous, path))
        }
        await rollback(join(library, '.library.json'), () => writeLibraryIndex(library, current))
        if (failures.length)
          throw new Error(
            t('skillBackup.restoreFailed', {
              detail: messageOf(error),
              paths: failures.join(' ')
            }),
            { cause: error }
          )
        throw error
      }
      const result: SkillRestoreResult = { updated: 0, edited: [], failed: [], kept: [...excluded] }
      for (const name of restoredNames) {
        const refreshed = await refreshSkill(library, name, targets())
        result.updated += refreshed.updated
        result.edited.push(...refreshed.edited)
        result.failed.push(...refreshed.failed)
      }
      for (const name of Object.keys(current.skills).filter(
        (name) => !Object.hasOwn(restored.skills, name)
      )) {
        for (const dir of targets()) {
          try {
            for (const copy of (await stampedCopies(dir)).filter((copy) => copy.name === name)) {
              try {
                const state = await classifySkillFolder(copy.folder, name)
                if (state !== 'absent' && state !== 'foreign') await trash(copy.folder, dir)
              } catch (error) {
                result.failed.push({ path: copy.folder, message: messageOf(error) })
              }
            }
          } catch (error) {
            result.failed.push({ path: join(dir, name), message: messageOf(error) })
          }
        }
      }
      await afterChange?.()
      await record(t('skillBackup.restored'), { force: true })
      for (const name of new Set([
        ...Object.keys(current.skills),
        ...Object.keys(restored.skills)
      ])) {
        if (excluded.has(name)) continue
        if (
          Object.hasOwn(current.skills, name) &&
          Object.hasOwn(restored.skills, name) &&
          current.skills[name].hash === restored.skills[name].hash
        )
          continue
        await appendSkillActivity(
          library,
          name,
          !Object.hasOwn(restored.skills, name)
            ? 'removed'
            : Object.hasOwn(current.skills, name)
              ? 'updated'
              : 'added'
        )
      }
      return result
    })
  }
  async function asBackupError<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work()
    } catch (error) {
      if (codeOf(error) !== 'UNKNOWN') throw new Error(t('skillBackup.failed'), { cause: error })
      throw error
    }
  }
  return {
    read: () => asBackupError(read),
    configure: (remote) => asBackupError(() => configure(remote)),
    record: (reason) => asBackupError(() => record(reason)),
    now: () =>
      asBackupError(() => record(t('skillBackup.manual'), { force: true, requirePush: true })),
    restore: (id, afterChange) => asBackupError(() => restore(id, afterChange))
  }
}
