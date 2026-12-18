import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SOURCE_FETCH } from '../../src/main/preview/source-fetch'
import { TaskSources } from '../../src/main/preview/task-sources'
import type { FrameworkHints, PageElement } from '../../src/main/preview/picker/page-events'
import { fixtureGitEnv, runGit } from '../fixtures/git'
import { taskOf } from '../fixtures/session'

type Fetch = typeof fetch

const NO_HINTS: FrameworkHints = { react: null, svelte: null, vue: null }

function element(hints: Partial<FrameworkHints>): PageElement {
  return {
    targetId: 't',
    tag: 'div',
    id: null,
    classes: [],
    text: '',
    box: { x: 0, y: 0, width: 1, height: 1 },
    styles: {
      color: '',
      backgroundColor: '',
      fontSize: '',
      fontFamily: '',
      display: '',
      position: ''
    },
    selector: 'div',
    components: [],
    hints: { ...NO_HINTS, ...hints }
  }
}

const svelte = (file: string): Partial<FrameworkHints> => ({
  svelte: { file, line: 1, column: 0 }
})

describe('TaskSources', () => {
  let sandbox: string
  let worktree: string
  let gitEnv: ReturnType<typeof vi.fn<(projectId: string) => Promise<NodeJS.ProcessEnv>>>

  function sources(): TaskSources {
    return new TaskSources({
      task: (taskId) => taskOf(taskId, { worktreePath: worktree }),
      gitEnv,
      pageUrl: () => 'http://h/'
    })
  }

  beforeEach(async () => {
    sandbox = await realpath(await mkdtemp(join(tmpdir(), 'moly-task-sources-')))
    worktree = join(sandbox, 'tree')
    await mkdir(join(worktree, 'src'), { recursive: true })
    gitEnv = vi.fn(async () => fixtureGitEnv(sandbox))
  })

  afterEach(async () => {
    vi.unstubAllGlobals()
    await rm(sandbox, { recursive: true, force: true })
  })

  it('resolves the git env only when a lookup needs the file list, and shares a listing in flight', async () => {
    await runGit(fixtureGitEnv(sandbox), worktree, 'init', '--quiet')
    await writeFile(join(worktree, 'src', 'App.svelte'), 'app')
    const task = sources()

    expect(await task.locate('t1', element({}), [])).toEqual({
      none: 'No source found. The agent gets the selector.'
    })
    const absolute = await task.locate('t1', element(svelte(join(worktree, 'src/App.svelte'))), [])
    expect(absolute).toMatchObject({ location: { file: 'src/App.svelte' } })
    expect(gitEnv).not.toHaveBeenCalled()

    const relative = element(svelte('src/App.svelte'))
    const both = await Promise.all([
      task.locate('t1', relative, []),
      task.locate('t1', relative, [])
    ])
    for (const result of both)
      expect(result).toMatchObject({ location: { file: 'src/App.svelte' } })
    expect(gitEnv).toHaveBeenCalledTimes(1)
  })

  it('refuses a local source over the download limit instead of reading it whole', async () => {
    const big = join(worktree, 'src', 'Big.svelte')
    await writeFile(big, 'x'.repeat(SOURCE_FETCH.maxBytes + 1))

    await expect(sources().locate('t1', element(svelte(big)), [])).rejects.toThrow(
      'src/Big.svelte is larger than 8 MiB'
    )
    await symlink(big, join(worktree, 'src', 'Link.svelte'))
    expect(
      await sources().locate('t1', element(svelte(join(worktree, 'src', 'Link.svelte'))), [])
    ).toEqual({ none: 'No source found. The agent gets the selector.' })
  })

  it('reconcile aborts the downloads of a task it drops', async () => {
    const signals: AbortSignal[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn<Fetch>((_input, init) => {
        if (init?.signal) signals.push(init.signal)
        return new Promise<Response>(() => {})
      })
    )
    const stack = 'Error\n    at Card (http://h/src/Card.tsx:1:1)'
    const task = sources()
    const lookup = task.locate('t1', element({ react: reactOf(stack) }), [])
    const outcome = expect(lookup).rejects.toThrow('The page reloaded before its source was found')
    await vi.waitFor(() => expect(signals).toHaveLength(1))

    task.reconcile(new Set())

    await outcome
    expect(signals[0].aborted).toBe(true)
  })
})

function reactOf(debugStack: string): FrameworkHints['react'] {
  return { debugStack, owner: null, ownerInstances: null, producerCount: 1 }
}
