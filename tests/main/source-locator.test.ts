import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import {
  identifySource,
  locateSource,
  mapPosition,
  parseStackFrames,
  pickCallSite,
  snippetOf,
  sourceMapUrlOf,
  type LocatorIo,
  type MappedSource
} from '../../src/main/preview/source-locator'
import type { FrameworkHints } from '../../src/main/preview/picker/page-events'
import { t } from '../../src/renderer/src/strings/t'

const CARD_SOURCE = readFileSync('tests/fixtures/source-map/Card.tsx', 'utf8')
const CARD_MODULE = readFileSync('tests/fixtures/source-map/Card.module.js', 'utf8')
const CARD_URL = 'http://h/src/Card.tsx?t=1'
const BUTTON_LINE = CARD_SOURCE.split('\n').findIndex((line) => line.includes('<button')) + 1

const TASK_2_STACK = [
  'Error: react-stack-top-frame',
  '    at exports.jsxDEV (http://h/node_modules/.vite/deps/react_jsx-dev-runtime.js?v=1:250:33)',
  '    at Card (http://h/src/Card.tsx?t=1:12:7)'
].join('\n')

// V8 reports 1-based columns at the start of the call expression.
function buttonCall(): { line: number; column: number } {
  const lines = CARD_MODULE.split('\n')
  const index = lines.findIndex((line) => line.includes('_jsxDEV("button"'))
  return { line: index + 1, column: lines[index].indexOf('_jsxDEV("button"') + 1 }
}

function inlineMap(moduleText: string, moduleUrl: string): unknown {
  const ref = sourceMapUrlOf(moduleText, moduleUrl)
  if (!ref?.startsWith('data:')) throw new Error('Expected an inline map')
  return JSON.parse(Buffer.from(ref.slice(ref.indexOf(',') + 1), 'base64').toString('utf8'))
}

function source(url: string, content: string | null = null): MappedSource {
  return { url, line: 5, content }
}

function reader(files: Record<string, string>): (file: string) => Promise<string | null> {
  return async (file) => files[file] ?? null
}

function listed(files: readonly string[]): () => Promise<readonly string[]> {
  return async () => files
}

const NO_HINTS: FrameworkHints = { react: null, svelte: null, vue: null }

function reactHints(debugStack: string | null): FrameworkHints {
  return {
    ...NO_HINTS,
    react: { debugStack, owner: 'Card', ownerInstances: 2, producerCount: 1 }
  }
}

function io(files: Record<string, string>, modules: Record<string, string> = {}): LocatorIo {
  return {
    fetchText: vi.fn(async (url: string) => {
      const text = modules[url]
      if (text === undefined) throw new Error(`Unexpected fetch ${url}`)
      return text
    }),
    files: async () => Object.keys(files),
    read: reader(files)
  }
}

describe('source-locator', () => {
  describe('frames', () => {
    it('picks the first frame outside dependencies', () => {
      expect(pickCallSite(parseStackFrames(TASK_2_STACK))).toEqual({
        url: 'http://h/src/Card.tsx?t=1',
        line: 12,
        column: 7
      })
      expect(
        pickCallSite(
          parseStackFrames(
            '    at jsxDEV (http://h/node_modules/.vite/deps/react.js:1:1)\n    at http://h/node_modules/x/y.js:2:3'
          )
        )
      ).toBeNull()
    })
  })

  describe('mapping', () => {
    it('maps the jsxDEV("button" call of the saved module to the <button line', () => {
      const { line, column } = buttonCall()
      expect(mapPosition(inlineMap(CARD_MODULE, CARD_URL), CARD_URL, line, column)).toEqual({
        url: 'http://h/src/Card.tsx',
        line: BUTTON_LINE,
        content: CARD_SOURCE
      })
    })

    it('finds the last source map comment and resolves it against the module', () => {
      expect(sourceMapUrlOf(CARD_MODULE, CARD_URL)).toMatch(/^data:application\/json;base64,/)
      expect(
        sourceMapUrlOf('x()\n//# sourceMappingURL=app.js.map\n', 'http://h/assets/app.js')
      ).toBe('http://h/assets/app.js.map')
      expect(
        sourceMapUrlOf(
          '//# sourceMappingURL=first.map\nx()\n//# sourceMappingURL=second.map',
          'http://h/a.js'
        )
      ).toBe('http://h/second.map')
      expect(sourceMapUrlOf('x()', 'http://h/a.js')).toBeNull()
    })
  })

  describe('identity', () => {
    it('confines absolute paths to the worktree and verifies their bytes without listing files', async () => {
      const read = reader({ 'src/Card.tsx': CARD_SOURCE })
      const unlisted = vi.fn(async (): Promise<readonly string[]> => [])
      expect(
        await identifySource(source('/w/src/Card.tsx', CARD_SOURCE), unlisted, read, '/w')
      ).toEqual({
        file: 'src/Card.tsx',
        verified: true
      })
      expect(
        await identifySource(source('/w/src/Card.tsx', 'other'), unlisted, read, '/w')
      ).toEqual({
        file: 'src/Card.tsx',
        verified: false
      })
      expect(
        await identifySource(
          source('/@fs/elsewhere/src/Card.tsx', CARD_SOURCE),
          unlisted,
          read,
          '/w'
        )
      ).toEqual({ outside: '/elsewhere/src/Card.tsx' })
      expect(
        await identifySource(source('http://h/@fs/elsewhere/src/Card.tsx'), unlisted, read, '/w')
      ).toEqual({ outside: '/elsewhere/src/Card.tsx' })
      expect(
        await identifySource(source('file:///elsewhere/Card.tsx'), unlisted, read, '/w')
      ).toEqual({
        outside: '/elsewhere/Card.tsx'
      })
      expect(unlisted).not.toHaveBeenCalled()
    })

    it('matches a URL path by suffix and never guesses between equal files', async () => {
      const files = ['src/Card.tsx', 'apps/web/src/Card.tsx', 'src/OtherCard.tsx']
      const url = 'http://h/src/Card.tsx'
      const onlyWeb = reader({ 'src/Card.tsx': 'old', 'apps/web/src/Card.tsx': CARD_SOURCE })
      expect(await identifySource(source(url, CARD_SOURCE), listed(files), onlyWeb, '/w')).toEqual({
        file: 'apps/web/src/Card.tsx',
        verified: true
      })
      const both = reader({ 'src/Card.tsx': CARD_SOURCE, 'apps/web/src/Card.tsx': CARD_SOURCE })
      expect(await identifySource(source(url, CARD_SOURCE), listed(files), both, '/w')).toEqual({
        ambiguous: ['src/Card.tsx', 'apps/web/src/Card.tsx']
      })
      expect(await identifySource(source(url), listed(files), both, '/w')).toBeNull()
      expect(await identifySource(source(url, 'neither'), listed(files), onlyWeb, '/w')).toBeNull()
      expect(await identifySource(source(url), listed(['src/Card.tsx']), both, '/w')).toEqual({
        file: 'src/Card.tsx',
        verified: false
      })
      expect(
        await identifySource(source(url, 'other'), listed(['src/Card.tsx']), both, '/w')
      ).toBeNull()
    })

    it('skips a candidate that cannot be read', async () => {
      const files = ['src/Card.tsx', 'apps/web/src/Card.tsx']
      const read = async (file: string): Promise<string | null> =>
        file === 'src/Card.tsx' ? null : CARD_SOURCE
      expect(
        await identifySource(
          source('http://h/src/Card.tsx', CARD_SOURCE),
          listed(files),
          read,
          '/w'
        )
      ).toEqual({ file: 'apps/web/src/Card.tsx', verified: true })
    })

    it('strips webpack namespaces and queries', async () => {
      expect(
        await identifySource(
          source('webpack://_N_E/./app/page.tsx?x'),
          listed(['app/page.tsx']),
          reader({ 'app/page.tsx': 'page' }),
          '/w'
        )
      ).toEqual({ file: 'app/page.tsx', verified: false })
    })
  })

  describe('snippet', () => {
    const text = (count: number): string =>
      Array.from({ length: count }, (_, index) => `line ${index + 1}`).join('\n')

    it('takes 15 lines around the line and cuts long lines', () => {
      expect(snippetOf(text(10), 3)).toMatchObject({ startLine: 1, endLine: 10 })
      const middle = snippetOf(text(100), 40)
      expect(middle).toMatchObject({ startLine: 25, endLine: 55 })
      expect(middle.text.split('\n')[0]).toBe('25| line 25')
      expect(middle.text.split('\n')).toHaveLength(31)
      const long = snippetOf(`${'x'.repeat(500)}\nshort`, 1)
      expect(long.text.split('\n')[0]).toBe(`1| ${'x'.repeat(160)}`)
    })
  })

  describe('chain', () => {
    const ctx = { worktree: '/w', servedFrom: ['/w/src/styles.css'] }

    it('resolves a React element to a verified line of the worktree', async () => {
      const { line, column } = buttonCall()
      const stack = `Error: react-stack-top-frame\n    at Card (${CARD_URL}:${line}:${column})`
      const files = { 'src/Card.tsx': CARD_SOURCE }
      const locatorIo = io(files, { [CARD_URL]: CARD_MODULE })
      expect(await locateSource(reactHints(stack), ctx, locatorIo)).toEqual({
        location: { file: 'src/Card.tsx', line: BUTTON_LINE, via: 'react', verified: true }
      })
      expect(locatorIo.fetchText).toHaveBeenCalledTimes(1)
    })

    it('skips the JSX runtime frame when dependencies are cached outside node_modules', async () => {
      const { line, column } = buttonCall()
      const stack = [
        'Error: react-stack-top-frame',
        '    at jsxDEV (http://h/@fs/tmp/vite-cache/deps/react_jsx-dev-runtime.js?v=1:250:33)',
        `    at Card (${CARD_URL}:${line}:${column})`
      ].join('\n')
      const locatorIo = io({ 'src/Card.tsx': CARD_SOURCE }, { [CARD_URL]: CARD_MODULE })
      expect(await locateSource(reactHints(stack), ctx, locatorIo)).toEqual({
        location: { file: 'src/Card.tsx', line: BUTTON_LINE, via: 'react', verified: true }
      })
    })

    it('refuses a page served from another folder', async () => {
      expect(
        await locateSource(
          reactHints(TASK_2_STACK),
          { worktree: '/w', servedFrom: ['/elsewhere/src/styles.css'] },
          io({})
        )
      ).toEqual({ none: t('frontend.servedElsewhere', { dir: '/elsewhere/src' }) })
    })

    it('falls back from React to Svelte to Vue to the selector', async () => {
      const files = { 'src/App.svelte': 'svelte', 'src/App.vue': 'vue' }
      const svelte = { file: 'src/App.svelte', line: 3, column: 2 }
      const vue = { file: '/w/src/App.vue', line: null }
      expect(await locateSource({ ...NO_HINTS, svelte, vue }, ctx, io(files))).toEqual({
        location: { file: 'src/App.svelte', line: 3, via: 'svelte', verified: false }
      })
      const absolute = io(files)
      const listing = vi.spyOn(absolute, 'files')
      expect(await locateSource({ ...NO_HINTS, vue }, ctx, absolute)).toEqual({
        location: { file: 'src/App.vue', line: 1, via: 'vue', verified: false }
      })
      expect(listing).not.toHaveBeenCalled()
      expect(await locateSource(reactHints(null), ctx, io(files))).toEqual({
        none: 'No source found. The agent gets the selector.'
      })
      expect(await locateSource(NO_HINTS, ctx, io(files))).toEqual({
        none: 'No source found. The agent gets the selector.'
      })
    })

    it('names a module without a map and files it cannot tell apart', async () => {
      expect(
        await locateSource(reactHints(TASK_2_STACK), ctx, io({}, { [CARD_URL]: 'export {}' }))
      ).toEqual({ none: `No source map at ${CARD_URL}` })
      const { line, column } = buttonCall()
      const stack = `    at Card (${CARD_URL}:${line}:${column})`
      const twins = { 'src/Card.tsx': CARD_SOURCE, 'copy/src/Card.tsx': CARD_SOURCE }
      expect(
        await locateSource(reactHints(stack), ctx, io(twins, { [CARD_URL]: CARD_MODULE }))
      ).toEqual({ none: 'Several files match src/Card.tsx. The agent gets the selector.' })
    })
  })
})
