import {
  chmod,
  lstat,
  mkdir,
  readFile,
  readlink,
  readdir,
  stat,
  symlink,
  utimes,
  writeFile
} from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { expect, it, vi } from 'vitest'
import {
  claudeStarts,
  claudeStartsIn,
  runningClaudeStarts
} from '../../src/main/skills/claude-processes'
import type { ProcessRow, ProcessTable } from '../../src/main/process/process-table'
import { freeOldPluginVersions } from '../../src/main/skills/plugin-cache'
import { SkillFormatRefusal } from '../../src/main/skills/skill-format'
import { renameSkillCopy, undoSkillRename, withSkillName } from '../../src/main/skills/tidy'
import { t } from '../../src/renderer/src/strings/t'
import { skillMarkdown, tempRoot } from '../fixtures/skills'
import { expectMode } from '../fixtures/fs'

vi.mock('electron', () => ({ app: { getPath: () => '/unused' } }))

const failing = vi.hoisted(() => ({ symlinks: false, writes: false }))
vi.mock('../../src/main/atomic-write', async (original) => {
  const atomic = await original<typeof import('../../src/main/atomic-write')>()
  return {
    ...atomic,
    writeAtomically: (...args: Parameters<typeof atomic.writeAtomically>) =>
      failing.writes
        ? Promise.reject(Object.assign(new Error('denied'), { code: 'EACCES' }))
        : atomic.writeAtomically(...args)
  }
})
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  return {
    ...fs,
    symlink: (...args: Parameters<typeof fs.symlink>) =>
      failing.symlinks
        ? Promise.reject(Object.assign(new Error('denied'), { code: 'EACCES' }))
        : fs.symlink(...args)
  }
})

interface Home {
  claude: string
  agents: string
  library: string
  put(path: string, text: string): Promise<void>
  skill(folder: string, name: string): Promise<void>
}

function home(): Home {
  const root = tempRoot('skills-tidy')
  const put = async (path: string, text: string): Promise<void> => {
    const file = join(root, path)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, text)
  }
  return {
    claude: join(root, 'claude'),
    agents: join(root, 'agents'),
    library: join(root, 'library'),
    put,
    skill: (folder, name) => put(join(folder, 'SKILL.md'), skillMarkdown(name, `${name} skill`))
  }
}

const exists = (path: string): Promise<boolean> =>
  lstat(path).then(
    () => true,
    () => false
  )

it('rewrites only the name in the frontmatter', () => {
  const text = '---\nname: review\ndescription: Review code\n---\nname: stays in the body\n'
  expect(withSkillName(text, 'review-kit')).toBe(
    '---\nname: review-kit\ndescription: Review code\n---\nname: stays in the body\n'
  )
  expect(withSkillName('---\nname: "Odd"\ndescription: x\n---\n', 'Odd Name')).toBe(
    '---\nname: "Odd Name"\ndescription: x\n---\n'
  )
  expect(() => withSkillName('no frontmatter', 'x')).toThrow()
})

it('renames a copy Moly controls: the folder and the name in its SKILL.md', async () => {
  const h = home()
  await h.skill('claude/skills/review', 'review')
  const previous = await renameSkillCopy(h, join(h.claude, 'skills/review'), 'review-mine')
  const moved = join(h.claude, 'skills/review-mine')
  expect(previous).toEqual({ path: moved, name: 'review', folder: 'review' })
  expect(await exists(join(h.claude, 'skills/review'))).toBe(false)
  expect(await readFile(join(moved, 'SKILL.md'), 'utf8')).toBe(
    skillMarkdown('review-mine', 'review skill')
  )
  await undoSkillRename(h, moved, { name: 'review', folder: 'review' })
  expect(await exists(moved)).toBe(false)
  expect(await readFile(join(h.claude, 'skills/review/SKILL.md'), 'utf8')).toBe(
    skillMarkdown('review', 'review skill')
  )
})

it('refuses a new name that breaks the SKILL.md format and changes nothing', async () => {
  const h = home()
  await h.skill('claude/skills/review', 'review')
  const before = await readdir(join(h.claude, 'skills'))
  const rename = renameSkillCopy(h, join(h.claude, 'skills/review'), 'Review--Mine')
  await expect(rename).rejects.toBeInstanceOf(SkillFormatRefusal)
  await expect(rename).rejects.toThrow(
    t('skills.formatRefused', {
      name: 'Review--Mine',
      reasons: [t('skills.format.nameCapitals'), t('skills.format.nameDoubleHyphen')].join('; ')
    })
  )
  expect(await readdir(join(h.claude, 'skills'))).toEqual(before)
  expect(await readFile(join(h.claude, 'skills/review/SKILL.md'), 'utf8')).toBe(
    skillMarkdown('review', 'review skill')
  )
})

it('moves the Claude link to a skills.sh copy along with it', async () => {
  const h = home()
  await linkedPonder(h)
  await renameSkillCopy(h, join(h.agents, 'skills/ponder'), 'ponder-owner')
  expect(await exists(join(h.claude, 'skills/ponder'))).toBe(false)
  expect(await readlink(join(h.claude, 'skills/ponder-owner'))).toBe(
    '../../agents/skills/ponder-owner'
  )
  expect(await readFile(join(h.claude, 'skills/ponder-owner/SKILL.md'), 'utf8')).toContain(
    'name: ponder-owner'
  )
})

it('refuses a name taken where a link to the copy lives and moves nothing', async () => {
  const h = home()
  await linkedPonder(h)
  await h.skill('claude/skills/foo', 'foo')
  await expect(renameSkillCopy(h, join(h.agents, 'skills/ponder'), 'foo')).rejects.toThrow(
    t('skills.renameTaken', { name: 'foo' })
  )
  expect(await exists(join(h.agents, 'skills/ponder/SKILL.md'))).toBe(true)
  expect(await exists(join(h.agents, 'skills/foo'))).toBe(false)
  expect(await readlink(join(h.claude, 'skills/ponder'))).toBe('../../agents/skills/ponder')
})

it('keeps every other frontmatter character as written, including replacement patterns', () => {
  const text = "---\nname: review\ndescription: costs $1, $&, $' and $$\n---\nbody\n"
  expect(withSkillName(text, 'review-kit')).toBe(text.replace('name: review', 'name: review-kit'))
})

it('replaces a block or folded name whole', () => {
  expect(withSkillName('---\nname: |\n  old\n  name\ndescription: x\n---\n', 'new')).toBe(
    '---\nname: new\ndescription: x\n---\n'
  )
  expect(withSkillName('---\nname: >-\n  old\n\n  name\ndescription: x\n---\n', 'new')).toBe(
    '---\nname: new\ndescription: x\n---\n'
  )
  expect(withSkillName('---\nname: >\n  old\n\n\n  more\ndescription: x\n---\n', 'new')).toBe(
    '---\nname: new\ndescription: x\n---\n'
  )
  expect(withSkillName('---\nname:\n  old\ndescription: x\n---\n', 'new')).toBe(
    '---\nname: new\ndescription: x\n---\n'
  )
  expect(withSkillName('---\nname: "old\n  name"\ndescription: x\n---\n', 'new')).toBe(
    '---\nname: new\ndescription: x\n---\n'
  )
})

it('refuses a rename when two links would need the same new path', async () => {
  const h = home()
  await linkedPonder(h)
  await symlink('../../agents/skills/ponder', join(h.claude, 'skills/ponder-alias'))
  await expect(renameSkillCopy(h, join(h.agents, 'skills/ponder'), 'ponder-owner')).rejects.toThrow(
    t('skills.renameLinksClash', { name: 'ponder-owner' })
  )
  expect(await exists(join(h.agents, 'skills/ponder/SKILL.md'))).toBe(true)
  expect(await readlink(join(h.claude, 'skills/ponder'))).toBe('../../agents/skills/ponder')
  expect(await readlink(join(h.claude, 'skills/ponder-alias'))).toBe('../../agents/skills/ponder')
})

it('refuses a rename when a link sits beside the copy or links lead through a chain', async () => {
  const h = home()
  await h.skill('agents/skills/ponder', 'ponder')
  await symlink('ponder', join(h.agents, 'skills/ponder-alias'))
  await h.put(
    'agents/.skill-lock.json',
    JSON.stringify({ version: 3, skills: { ponder: { source: 'owner/ponder' } } })
  )
  const copy = join(h.agents, 'skills/ponder')
  const clash = t('skills.renameLinksClash', { name: 'ponder-owner' })
  await expect(renameSkillCopy(h, copy, 'ponder-owner')).rejects.toThrow(clash)
  expect(await exists(join(copy, 'SKILL.md'))).toBe(true)
  expect(await exists(join(h.agents, 'skills/ponder-owner'))).toBe(false)

  await mkdir(join(h.claude, 'skills'), { recursive: true })
  await symlink('../../agents/skills/ponder-alias', join(h.claude, 'skills/ponder-chain'))
  await expect(renameSkillCopy(h, copy, 'ponder-owner')).rejects.toThrow(clash)
  expect(await readlink(join(h.claude, 'skills/ponder-chain'))).toBe(
    '../../agents/skills/ponder-alias'
  )
})

it.skipIf(process.getuid?.() === 0)(
  'fails with the folder named when the copy cannot be written, and changes nothing',
  async () => {
    const h = home()
    await h.skill('claude/skills/review', 'review')
    const folder = join(h.claude, 'skills/review')
    await chmod(folder, 0o555)
    try {
      await expect(renameSkillCopy(h, folder, 'review-mine')).rejects.toThrow(
        new Error(t('skills.renameNotWritable', { folder }))
      )
    } finally {
      await chmod(folder, 0o755)
    }
    expect(await exists(join(h.claude, 'skills/review-mine'))).toBe(false)
    expect(await readFile(join(folder, 'SKILL.md'), 'utf8')).toBe(
      skillMarkdown('review', 'review skill')
    )
  }
)

async function linkedPonder(h: Home): Promise<void> {
  await h.skill('agents/skills/ponder', 'ponder')
  await mkdir(join(h.claude, 'skills'), { recursive: true })
  await symlink('../../agents/skills/ponder', join(h.claude, 'skills/ponder'))
  await h.put(
    'agents/.skill-lock.json',
    JSON.stringify({ version: 3, skills: { ponder: { source: 'owner/ponder' } } })
  )
}

it.skipIf(process.getuid?.() === 0)(
  'refuses up front when the folder holding a link cannot be written',
  async () => {
    const h = home()
    await linkedPonder(h)
    const folder = join(h.claude, 'skills')
    await chmod(folder, 0o555)
    try {
      await expect(
        renameSkillCopy(h, join(h.agents, 'skills/ponder'), 'ponder-owner')
      ).rejects.toThrow(new Error(t('skills.renameNotWritable', { folder })))
    } finally {
      await chmod(folder, 0o755)
    }
    expect(await exists(join(h.agents, 'skills/ponder/SKILL.md'))).toBe(true)
    expect(await exists(join(h.agents, 'skills/ponder-owner'))).toBe(false)
  }
)

it.skipIf(process.getuid?.() === 0)(
  'refuses up front when the parent folder of the copy cannot be written',
  async () => {
    const h = home()
    await h.skill('claude/skills/review', 'review')
    const folder = join(h.claude, 'skills')
    await chmod(folder, 0o555)
    try {
      await expect(renameSkillCopy(h, join(folder, 'review'), 'review-mine')).rejects.toThrow(
        new Error(t('skills.renameNotWritable', { folder }))
      )
    } finally {
      await chmod(folder, 0o755)
    }
    expect(await exists(join(folder, 'review/SKILL.md'))).toBe(true)
  }
)

it('puts the copy and its SKILL.md back when a link move fails after the copy moved', async () => {
  const h = home()
  await linkedPonder(h)
  const copy = join(h.agents, 'skills/ponder')
  failing.symlinks = true
  try {
    await expect(renameSkillCopy(h, copy, 'ponder-owner')).rejects.toThrow(
      new Error(t('skills.renameNotWritable', { folder: join(h.claude, 'skills') }))
    )
  } finally {
    failing.symlinks = false
  }
  expect(await exists(join(h.agents, 'skills/ponder-owner'))).toBe(false)
  expect(await readFile(join(copy, 'SKILL.md'), 'utf8')).toBe(
    skillMarkdown('ponder', 'ponder skill')
  )
  expect(await readlink(join(h.claude, 'skills/ponder'))).toBe('../../agents/skills/ponder')
})

it('puts a moved link back when SKILL.md cannot be written after the links moved', async () => {
  const h = home()
  await linkedPonder(h)
  const copy = join(h.agents, 'skills/ponder')
  failing.writes = true
  try {
    await expect(renameSkillCopy(h, copy, 'ponder-owner')).rejects.toThrow(
      new Error(t('skills.renameNotWritable', { folder: copy }))
    )
  } finally {
    failing.writes = false
  }
  expect(await exists(join(h.agents, 'skills/ponder-owner'))).toBe(false)
  expect(await exists(join(h.claude, 'skills/ponder-owner'))).toBe(false)
  expect(await readlink(join(h.claude, 'skills/ponder'))).toBe('../../agents/skills/ponder')
  expect(await readFile(join(copy, 'SKILL.md'), 'utf8')).toBe(
    skillMarkdown('ponder', 'ponder skill')
  )
})

it('keeps the mode of SKILL.md through Rename and Undo', async () => {
  const h = home()
  await h.skill('claude/skills/review', 'review')
  await chmod(join(h.claude, 'skills/review/SKILL.md'), 0o644)
  const previous = await renameSkillCopy(h, join(h.claude, 'skills/review'), 'review-mine')
  await expectMode(join(h.claude, 'skills', 'review-mine', 'SKILL.md'), 0o644)
  await undoSkillRename(h, previous.path, { name: previous.name, folder: previous.folder })
  await expectMode(join(h.claude, 'skills', 'review', 'SKILL.md'), 0o644)
})

it('leaves plugin names, library copies and taken names as they are', async () => {
  const h = home()
  const cache = 'claude/plugins/cache/market/kit/1.0.0'
  await h.skill(`${cache}/skills/review`, 'review')
  await h.put(
    'claude/plugins/installed_plugins.json',
    JSON.stringify({
      version: 2,
      plugins: { 'kit@market': [{ installPath: '/x', version: '1.0.0' }] }
    })
  )
  await expect(
    renameSkillCopy(h, join(h.claude, cache, 'skills/review'), 'review-kit')
  ).rejects.toThrow(t('skills.renameNotAllowed'))
  await h.skill('claude/skills/placed', 'placed')
  await h.put(
    'claude/skills/placed/.molylab-skill.json',
    JSON.stringify({ name: 'placed', libraryHash: 'a', contentHash: 'a' })
  )
  await expect(renameSkillCopy(h, join(h.claude, 'skills/placed'), 'placed-two')).rejects.toThrow(
    t('skills.renameLibraryCopy', { name: 'placed' })
  )
  await h.skill('claude/skills/one', 'one')
  await h.skill('claude/skills/two', 'two')
  await expect(renameSkillCopy(h, join(h.claude, 'skills/one'), 'two')).rejects.toThrow(
    t('skills.renameTaken', { name: 'two' })
  )
  expect(await exists(join(dirname(h.claude), cache, 'skills/review'))).toBe(true)
  expect(await exists(join(h.claude, 'skills/placed'))).toBe(true)
  expect(await exists(join(h.claude, 'skills/one'))).toBe(true)
})

it('moves only plugin versions no install uses to the Trash', async () => {
  const h = home()
  const cache = 'claude/plugins/cache/market/mem'
  for (const version of ['1.0.0', '2.0.0', '3.0.0'])
    await h.skill(`${cache}/${version}/skills/recall`, 'recall')
  await h.put(
    'claude/plugins/installed_plugins.json',
    JSON.stringify({
      version: 2,
      plugins: {
        'mem@market': [
          { scope: 'project', projectPath: '/repo', installPath: '/x', version: '2.0.0' },
          { scope: 'user', installPath: '/x', version: '3.0.0' }
        ]
      }
    })
  )
  const trash = vi.fn(async (): Promise<void> => undefined)
  const none = async (): Promise<number[]> => []
  expect(await freeOldPluginVersions(h.claude, 'mem@market', trash, none)).toBe(1)
  expect(trash.mock.calls).toEqual([[join(h.claude, 'plugins/cache/market/mem/1.0.0')]])
  await expect(freeOldPluginVersions(h.claude, '../x@market', trash, none)).rejects.toThrow(
    t('skills.pluginUnknown', { id: '../x@market' })
  )
})

it('keeps old plugin versions while a Claude session older than the update runs', async () => {
  const h = home()
  const cache = 'claude/plugins/cache/market/mem'
  for (const version of ['1.0.0', '2.0.0']) await h.skill(`${cache}/${version}/skills/r`, 'r')
  await h.put(
    'claude/plugins/installed_plugins.json',
    JSON.stringify({
      version: 2,
      plugins: { 'mem@market': [{ scope: 'user', installPath: '/x', version: '2.0.0' }] }
    })
  )
  const updated = (await stat(join(h.claude, 'plugins/installed_plugins.json'))).mtimeMs
  const trash = vi.fn(async (): Promise<void> => undefined)
  await expect(
    freeOldPluginVersions(h.claude, 'mem@market', trash, async () => [updated - 60_000])
  ).rejects.toThrow(t('skills.tidyFreeInUse', { pack: 'mem' }))
  expect(trash).not.toHaveBeenCalled()
  expect(
    await freeOldPluginVersions(h.claude, 'mem@market', trash, async () => [updated + 60_000])
  ).toBe(1)
})

it('finds when each running Claude process started', () => {
  const now = Date.parse('2026-11-16T12:00:00Z')
  const output = [
    '  01:30 /Users/a/.local/share/claude/versions/2.1.0 --resume',
    '1-02:00:00 node /usr/local/bin/claude',
    '  05:00 /Applications/Claude.app/Contents/MacOS/Claude',
    '  00:10 /bin/zsh -l'
  ].join('\n')
  expect(claudeStarts(output, now)).toEqual([now - 90_000, now - 26 * 3_600_000])
})

const windowsTable = (lines: (string | null)[]): ProcessTable => {
  const rows = lines.map((commandLine, index): ProcessRow => ({
    pid: 100 + index,
    parentPid: 1,
    startedAt: 1000 + index,
    commandLine
  }))
  return { rows: new Map(rows.map((row) => [row.pid, row])), children: new Map() }
}
const windowsLines = [
  '"C:\\Users\\a\\.local\\bin\\claude.exe" --resume',
  'C:\\Users\\a\\.local\\share\\claude\\versions\\2.1.0',
  'node.exe C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js',
  'C:\\tools\\claudette.exe',
  'notepad.exe C:\\notes\\claude.txt',
  null
]

it('finds when each running Claude process started on Windows', async () => {
  expect(claudeStartsIn(windowsTable(windowsLines))).toEqual([1000, 1001, 1002])
  expect(await runningClaudeStarts('windows', async () => windowsTable(windowsLines))).toEqual([
    1000, 1001, 1002
  ])
  await expect(
    runningClaudeStarts('windows', () => Promise.reject(new Error('unreadable')))
  ).rejects.toThrow('unreadable')
})

it('keeps old plugin versions after a downgrade while an older session runs', async () => {
  const h = home()
  const cache = 'claude/plugins/cache/market/mem'
  for (const version of ['1.0.0', '2.0.0']) await h.skill(`${cache}/${version}/skills/r`, 'r')
  const tenDaysAgo = new Date(Date.now() - 10 * 86_400_000)
  await utimes(join(h.claude, 'plugins/cache/market/mem/1.0.0'), tenDaysAgo, tenDaysAgo)
  await h.put(
    'claude/plugins/installed_plugins.json',
    JSON.stringify({
      version: 2,
      plugins: { 'mem@market': [{ scope: 'user', installPath: '/x', version: '1.0.0' }] }
    })
  )
  const trash = vi.fn(async (): Promise<void> => undefined)
  const fiveDaysAgo = Date.now() - 5 * 86_400_000
  await expect(
    freeOldPluginVersions(h.claude, 'mem@market', trash, async () => [fiveDaysAgo])
  ).rejects.toThrow(t('skills.tidyFreeInUse', { pack: 'mem' }))
  expect(trash).not.toHaveBeenCalled()
})

it('uses the recorded switch time of the current version when there is one', async () => {
  const h = home()
  const cache = 'claude/plugins/cache/market/mem'
  for (const version of ['1.0.0', '2.0.0']) await h.skill(`${cache}/${version}/skills/r`, 'r')
  const switched = Date.now() - 3 * 86_400_000
  await h.put(
    'claude/plugins/installed_plugins.json',
    JSON.stringify({
      version: 2,
      plugins: {
        'mem@market': [
          {
            scope: 'user',
            installPath: '/x',
            version: '2.0.0',
            lastUpdated: new Date(switched).toISOString()
          }
        ]
      }
    })
  )
  const trash = vi.fn(async (): Promise<void> => undefined)
  expect(
    await freeOldPluginVersions(h.claude, 'mem@market', trash, async () => [switched + 60_000])
  ).toBe(1)
  await expect(
    freeOldPluginVersions(h.claude, 'mem@market', trash, async () => [switched - 60_000])
  ).rejects.toThrow(t('skills.tidyFreeInUse', { pack: 'mem' }))
})

it('uses the newest switch among all installs of the plugin', async () => {
  const h = home()
  const cache = 'claude/plugins/cache/market/mem'
  for (const version of ['1.0.0', '2.0.0', '3.0.0'])
    await h.skill(`${cache}/${version}/skills/r`, 'r')
  const day = 86_400_000
  const stamp = (ago: number): string => new Date(Date.now() - ago * day).toISOString()
  await h.put(
    'claude/plugins/installed_plugins.json',
    JSON.stringify({
      version: 2,
      plugins: {
        'mem@market': [
          { scope: 'user', installPath: '/x', version: '2.0.0', lastUpdated: stamp(10) },
          {
            scope: 'project',
            installPath: '/y',
            projectPath: '/p',
            version: '3.0.0',
            lastUpdated: stamp(1)
          }
        ]
      }
    })
  )
  const trash = vi.fn(async (): Promise<void> => undefined)
  await expect(
    freeOldPluginVersions(h.claude, 'mem@market', trash, async () => [Date.now() - 3 * day])
  ).rejects.toThrow(t('skills.tidyFreeInUse', { pack: 'mem' }))
  expect(trash).not.toHaveBeenCalled()
})
