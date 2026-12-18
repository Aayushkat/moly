import { readFile } from 'node:fs/promises'
import type { StrictProbe } from '../../shared/types'
import { t } from '../../renderer/src/strings/t'
import { runLoginShell } from '../agents/shell-path'
import { unlessCode } from '../errno'
import { shellQuote } from '../shell-quote'
import { relativeInside } from '../path-check'
import { splitLines } from '../../shared/lines'

const DEFAULT_PROBE_BINS = ['node', 'npm', 'python3', 'cargo', 'bun', 'uv', 'git', 'gh', 'docker']
const HOME_IMPORT = /(?:^|\s)@~\/(\S+)/g

// bin -> what `command -v` printed, empty when the shell did not find it.
function parseFound(output: string): Map<string, string> {
  const found = new Map<string, string>()
  for (const line of splitLines(output)) {
    const split = line.indexOf('=')
    if (split > 0) found.set(line.slice(0, split), line.slice(split + 1))
  }
  return found
}

async function homeImports(file: string): Promise<string[]> {
  const text = await unlessCode('ENOENT', '', readFile(file, 'utf8'))
  const paths = [...text.matchAll(HOME_IMPORT)].map((match) => `~/${match[1]}`)
  return [...new Set(paths)].map((path) => t('strict.homeImport', { file, path }))
}

export async function probeStrictHome(input: {
  home: string
  realHome: string
  shell: string
  normalEnv: NodeJS.ProcessEnv
  strictEnv: NodeJS.ProcessEnv
  bins?: string[]
  claudeMdFiles: string[]
}): Promise<Pick<StrictProbe, 'missingTools' | 'notes'>> {
  const bins = input.bins ?? DEFAULT_PROBE_BINS
  const command = bins
    .map((bin) => `printf '%s=%s\\n' ${shellQuote(bin)} "$(command -v ${shellQuote(bin)})"`)
    .join('; ')
  const runs = await Promise.allSettled(
    [input.normalEnv, input.strictEnv].map((env) => runLoginShell(input.shell, command, env))
  )
  const notes: string[] = []
  const [normal, strict] = runs.map((run) => {
    if (run.status === 'fulfilled') return run.value
    const message = run.reason instanceof Error ? run.reason.message : String(run.reason)
    notes.push(t('strict.probeFailed', { shell: input.shell, message }))
    return null
  })
  const missingTools: StrictProbe['missingTools'] = []
  if (typeof normal === 'string' && typeof strict === 'string') {
    const normalFound = parseFound(normal)
    const strictFound = parseFound(strict)
    for (const bin of bins) {
      const path = normalFound.get(bin)
      if (!path || strictFound.get(bin)) continue
      const rel = relativeInside(path, input.realHome)
      missingTools.push({ bin, hint: rel ? rel.split('/')[0] : null })
    }
  }
  for (const file of input.claudeMdFiles) notes.push(...(await homeImports(file)))
  return { missingTools, notes }
}
