import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MAX_THEME_BYTES,
  MAX_THEME_DECLARATIONS,
  MAX_THEME_IMPORTS,
  readProjectTheme,
  tailwindVersion,
  worktreeThemeIo
} from '../../src/main/frontend/theme/project-theme'
import { classifyVariable, tokensFromVariables } from '../../src/main/frontend/theme/css-variables'
import { TOKEN_CATEGORIES, type ProjectTheme } from '../../src/shared/theme'

const worktree = process.cwd()
const input = {
  worktree,
  entries: [resolve(worktree, 'entry.css')],
  tailwind: 4 as const,
  configPath: null,
  variables: []
}
it('reads the fixture and installed package theme', async () => {
  const result = await readProjectTheme(
    { ...input, entries: [resolve(worktree, 'tests/fixtures/frontend-app/src/styles.css')] },
    {
      read: (path) => readFile(path, 'utf8').catch(() => null)
    }
  )
  expect(result.unresolved).toEqual([])
  for (const [category, name] of [
    ['color', 'red-500'],
    ['color', 'brand-500'],
    ['fontSize', 'sm'],
    ['radius', 'lg'],
    ['shadow', 'md']
  ]) {
    expect(result.tokens).toContainEqual(expect.objectContaining({ category, name }))
  }
})
it('fails closed for missing imports and skips remote fonts', async () => {
  const result = await readProjectTheme(input, {
    read: async (path) => (path === input.entries[0] ? '@import "./missing.css";' : null)
  })
  expect(result.unavailable).toEqual(TOKEN_CATEGORIES)
  expect(result.unresolved).toEqual(['./missing.css'])
  const remote = await readProjectTheme(input, {
    read: async () =>
      '@import "https://fonts.example/x.css"; @import url(//fonts.example/y.css); @theme { --color-ink: black; }'
  })
  expect(remote.unavailable).toEqual([])
  expect(remote.unresolved).toEqual([])
})
it('never reads paths outside the worktree', async () => {
  const read = vi.fn(async () => '')
  const result = await readProjectTheme({ ...input, entries: ['/outside.css'] }, { read })
  expect(read).not.toHaveBeenCalled()
  expect(result.unavailable).toEqual(TOKEN_CATEGORIES)
})
it('applies imports in place and refuses cycles and depth overflow', async () => {
  const files = new Map([
    [input.entries[0], '@theme { --color-ink: red; } @import "./b.css";'],
    [resolve(worktree, 'b.css'), '@theme { --color-ink: blue; }']
  ])
  const io = {
    read: async (path: string) => files.get(path) ?? null
  }
  expect((await readProjectTheme(input, io)).tokens).toContainEqual({
    category: 'color',
    name: 'ink',
    value: 'blue'
  })
  files.set(resolve(worktree, 'b.css'), '@import "./entry.css";')
  expect((await readProjectTheme(input, io)).unavailable).toEqual(TOKEN_CATEGORIES)
})
it('reads and parses a repeatedly imported sheet once and still applies each import in order', async () => {
  const files = new Map([
    [
      input.entries[0],
      '@import "./a.css"; @import "./b.css"; @theme { --color-ink: red; } @import "./a.css";'
    ],
    [resolve(worktree, 'a.css'), '@theme { --color-ink: blue; }'],
    [resolve(worktree, 'b.css'), '@import "./a.css"; @import "./a.css";']
  ])
  const read = vi.fn(async (path: string) => files.get(path) ?? null)
  const result = await readProjectTheme(input, { read })
  expect(result.unresolved).toEqual([])
  expect(result.tokens).toContainEqual({ category: 'color', name: 'ink', value: 'blue' })
  expect(read.mock.calls.map(([path]) => path).sort()).toEqual([...files.keys()].sort())
})
it('reports the theme unresolved once expanded imports, bytes or declarations pass their caps', async () => {
  const branching = new Map([[input.entries[0], '@import "./1.css"; @import "./1.css";']])
  for (let index = 1; index <= 8; index++)
    branching.set(
      resolve(worktree, `${index}.css`),
      index === 8 ? '@theme { --color-ink: red; }' : `@import "./${index + 1}.css";`.repeat(2)
    )
  expect(2 ** 9).toBeGreaterThan(MAX_THEME_IMPORTS)
  const io = (files: Map<string, string>): { read: (path: string) => Promise<string | null> } => ({
    read: async (path) => files.get(path) ?? null
  })
  const imports = await readProjectTheme(input, io(branching))
  expect(imports.unresolved).not.toEqual([])
  expect(imports.tokens).toEqual([])

  const sheet = resolve(worktree, 'big.css')
  const repeats = 4
  const big = `/* ${'x'.repeat(Math.ceil(MAX_THEME_BYTES / repeats))} */`
  const bytes = await readProjectTheme(
    input,
    io(
      new Map([
        [input.entries[0], '@import "./big.css";'.repeat(repeats)],
        [sheet, big]
      ])
    )
  )
  expect(bytes.unresolved).toEqual(['./big.css'])

  const half = Math.ceil(MAX_THEME_DECLARATIONS / 2) + 1
  const many = `@theme { ${Array.from({ length: half }, (_, i) => `--color-c${i}: red;`).join(' ')} }`
  const declarations = await readProjectTheme(
    input,
    io(
      new Map([
        [input.entries[0], '@import "./many.css"; @import "./many.css";'],
        [resolve(worktree, 'many.css'), many]
      ])
    )
  )
  expect(declarations.unresolved).toEqual(['./many.css'])
  expect(declarations.unavailable).toEqual(TOKEN_CATEGORIES)
})
it('classifies variables by value and name', () => {
  for (const [name, value, category] of [
    ['--brand', '#ff0000', 'color'],
    ['--brand-mix', 'color-mix(in oklab, red 50%, blue)', 'color'],
    ['--space-4', '1rem', 'spacing'],
    ['--radius-card', '12px', 'radius'],
    ['--shadow-card', '0 1px 2px rgb(0 0 0 / .1)', 'shadow'],
    ['--font-size-lg', '1.125rem', 'fontSize'],
    ['--font-weight-bold', '700', 'fontWeight'],
    ['--border-width', '1px', 'borderWidth'],
    ['--foo', 'auto', null]
  ])
    expect(classifyVariable(name as string, value as string)).toBe(category)
  expect(
    tokensFromVariables([
      { name: '--brand', value: '#fff' },
      { name: '--foo', value: 'auto' }
    ])
  ).toEqual([{ category: 'color', name: '--brand', value: '#fff' }])
})
it('resolves package style exports and limits import depth', async () => {
  const files = new Map([
    [input.entries[0], '@import "palette";'],
    [
      resolve(worktree, 'node_modules/palette/package.json'),
      JSON.stringify({ exports: { '.': { style: './theme.css' } }, style: './wrong.css' })
    ],
    [resolve(worktree, 'node_modules/palette/theme.css'), '@theme { --color-brand: #123; }']
  ])
  const io = {
    read: async (path: string) => files.get(path) ?? null
  }
  expect((await readProjectTheme(input, io)).tokens).toContainEqual({
    category: 'color',
    name: 'brand',
    value: '#123'
  })
  const nestedEntry = resolve(worktree, 'app/src/styles.css')
  files.set(nestedEntry, '@import "palette/theme";')
  files.set(
    resolve(worktree, 'app/node_modules/palette/package.json'),
    JSON.stringify({ exports: { './theme': './theme.css' } })
  )
  files.set(
    resolve(worktree, 'app/node_modules/palette/theme.css'),
    '@theme { --color-ink: #000; }'
  )
  const nested = await readProjectTheme({ ...input, entries: [nestedEntry] }, io)
  expect(nested.tokens).toContainEqual({ category: 'color', name: 'ink', value: '#000' })
  expect(nested.unresolved).toEqual([])
  files.set(input.entries[0], '@import "./1.css";')
  for (let index = 1; index <= 9; index++)
    files.set(resolve(worktree, `${index}.css`), `@import "./${index + 1}.css";`)
  const result = await readProjectTheme(input, io)
  expect(result.unresolved).toEqual(['./9.css'])
  expect(result.tokens).toEqual([])
})
it('routes v3 configs and plain CSS variables', async () => {
  const io = {
    read: async () => `export default { theme: { spacing: { 4: '1rem' } } }`
  }
  expect(
    (await readProjectTheme({ ...input, tailwind: 3, configPath: 'tailwind.config.ts' }, io)).tokens
  ).toEqual([{ category: 'spacing', name: '4', value: '1rem' }])
  expect(
    (
      await readProjectTheme(
        { ...input, tailwind: null, variables: [{ name: '--ink', value: '#000' }] },
        io
      )
    ).tokens
  ).toEqual([{ category: 'color', name: '--ink', value: '#000' }])
})

describe('package reads through the worktree', () => {
  let tree = ''
  afterEach(async () => {
    if (tree) await rm(dirname(tree), { recursive: true, force: true })
  })
  async function worktree(files: Record<string, string>): Promise<string> {
    tree = join(await realpath(await mkdtemp(join(tmpdir(), 'theme-io-'))), 'tree')
    for (const [path, text] of Object.entries(files)) {
      await mkdir(dirname(join(tree, path)), { recursive: true })
      await writeFile(join(tree, path), text)
    }
    return tree
  }
  const themeOf = (root: string, entry: string): Promise<ProjectTheme> =>
    readProjectTheme(
      {
        worktree: root,
        entries: [join(root, entry)],
        tailwind: 4,
        configPath: null,
        variables: []
      },
      worktreeThemeIo(root)
    )
  it('reads tailwindcss index.css and theme.css through a symlinked node_modules', async () => {
    const root = await worktree({
      'src/styles.css': '@import "tailwindcss";',
      'src/theme.css': '@import "tailwindcss/theme.css";'
    })
    await symlink(resolve('node_modules'), join(root, 'node_modules'), 'dir')
    for (const entry of ['src/styles.css', 'src/theme.css']) {
      const theme = await themeOf(root, entry)
      expect(theme.unresolved).toEqual([])
      expect(theme.tokens).toContainEqual({ category: 'fontSize', name: 'base', value: '1rem' })
    }
    expect(await tailwindVersion(root, 'src', worktreeThemeIo(root))).toBe(4)
  })
  it('resolves nested, scoped, aliased and store-linked packages', async () => {
    const root = await worktree({
      'apps/web/src/styles.css': '@import "palette"; @import "@scope/kit"; @import "alias";',
      'apps/web/node_modules/palette/package.json': '{"style":"theme.css"}',
      'apps/web/node_modules/palette/theme.css': '@theme { --color-ink: #000; }',
      'node_modules/@scope/kit/package.json': '{"exports":{".":{"style":"./kit.css"}}}',
      'node_modules/@scope/kit/kit.css': '@theme { --color-kit: #111; }',
      'node_modules/alias/package.json': '{"name":"real-name","exports":"./a.css"}',
      'node_modules/alias/a.css': '@import "./parts/b.css";',
      'node_modules/alias/parts/b.css': '@theme { --color-alias: #222; }',
      'node_modules/tailwindcss/package.json': '{"version":"3.4.1"}'
    })
    const theme = await themeOf(root, 'apps/web/src/styles.css')
    expect(theme.unresolved).toEqual([])
    for (const name of ['ink', 'kit', 'alias'])
      expect(theme.tokens).toContainEqual(expect.objectContaining({ category: 'color', name }))
    expect(await tailwindVersion(root, 'apps/web', worktreeThemeIo(root))).toBe(3)

    await rm(join(root, 'node_modules/@scope/kit'), { recursive: true })
    await mkdir(join(dirname(root), 'store/kit'), { recursive: true })
    await writeFile(
      join(dirname(root), 'store/kit/package.json'),
      '{"exports":{".":{"style":"./kit.css"}}}'
    )
    await writeFile(join(dirname(root), 'store/kit/kit.css'), '@theme { --color-kit: #333; }')
    await symlink(join(dirname(root), 'store/kit'), join(root, 'node_modules/@scope/kit'))
    expect((await themeOf(root, 'apps/web/src/styles.css')).tokens).toContainEqual({
      category: 'color',
      name: 'kit',
      value: '#333'
    })
  })
  it('leaves escaping targets and imports, and refused files, unresolved while the rest loads', async () => {
    const read = vi.fn()
    const root = await worktree({
      'src/secret.css': '@theme { --color-secret: red; }',
      'src/styles.css':
        '@import "styled"; @import "exported/x"; @import "inner"; @import "script"; @import "./ok.css";',
      'src/ok.css': '@theme { --color-ok: green; }',
      'node_modules/styled/package.json': '{"style":"../../src/secret.css"}',
      'node_modules/exported/package.json': '{"exports":{"./x":"../../src/secret.css"}}',
      'node_modules/inner/package.json': '{}',
      'node_modules/inner/index.css': '@import "../styled/../../src/secret.css";',
      'node_modules/script/package.json': '{"style":"index.js"}',
      'node_modules/script/index.js': 'throw 1'
    })
    const io = worktreeThemeIo(root)
    const theme = await readProjectTheme(
      {
        worktree: root,
        entries: [join(root, 'src/styles.css')],
        tailwind: 4,
        configPath: null,
        variables: []
      },
      { read: (path) => (read(path), io.read(path)) }
    )
    expect(theme.unresolved).toEqual([
      'styled',
      'exported/x',
      '../styled/../../src/secret.css',
      'script'
    ])
    expect(read).not.toHaveBeenCalledWith(join(root, 'src/secret.css'))
    expect(read).toHaveBeenCalledWith(join(root, 'src/ok.css'))
  })
})
