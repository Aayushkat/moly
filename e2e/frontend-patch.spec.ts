import { expect, test } from '@playwright/test'
import { assemblePageScript } from '../src/main/preview/page-script'
import {
  PATCH_FUNCTIONS,
  type endPatch as EndPatch,
  type startPatch as StartPatch
} from '../src/main/preview/picker/page/patch'
import { close, launch } from './launch'

// Declared beside patchRuns in the assembled page script; the runner rewrites imported names.
declare const startPatch: typeof StartPatch
declare const endPatch: typeof EndPatch

interface PatchCase {
  style: string
  css: Record<string, string>
  // A change the page makes while the patch is on.
  page: [string, string] | null
}

interface PatchRun {
  before: string
  patched: string
  ended: string
}

// A page function: it patches a fresh element per case and ends the patch, as Cancel does.
function patchRuns(cases: PatchCase[]): PatchRun[] {
  return cases.map(({ style, css, page }) => {
    const element = document.createElement('p')
    document.body.append(element)
    if (style) element.setAttribute('style', style)
    const before = element.style.cssText
    const patch = startPatch(
      [element],
      'e1',
      css,
      null,
      { classIncludes: [], text: null },
      () => {}
    )
    const patched = element.style.cssText
    if (page) element.style.setProperty(page[0], page[1])
    endPatch(patch)
    const ended = element.style.cssText
    element.remove()
    return { before, patched, ended }
  })
}

// jsdom lists shorthands among a style's items and serialises var() differently, so how a patch
// is undone is pinned in Chromium, the engine the preview runs.
test('Cancel restores the inline style the patch replaced', async () => {
  const restored: [string, PatchCase][] = [
    ['a hex color', { style: '', css: { color: '#ff0000' }, page: null }],
    [
      'a shorthand the page serialises differently',
      { style: '', css: { padding: '4px 4px' }, page: null }
    ],
    [
      'a shorthand over a longhand',
      { style: 'padding-left: 8px', css: { padding: '1rem' }, page: null }
    ],
    [
      'an important longhand',
      { style: 'margin-top: 2px !important', css: { margin: '1rem' }, page: null }
    ],
    ['a var() shorthand', { style: '', css: { 'border-radius': 'var(--radius)' }, page: null }],
    [
      'a var() color shorthand',
      { style: '', css: { 'border-color': 'hsl(var(--border))' }, page: null }
    ],
    [
      'a var() shorthand over a longhand',
      {
        style: 'border-top-left-radius: 4px',
        css: { 'border-radius': 'var(--radius)' },
        page: null
      }
    ]
  ]
  const kept: PatchCase = {
    style: 'padding-left: 8px',
    css: { padding: '1rem' },
    page: ['padding-top', '2px']
  }
  const launched = await launch()
  try {
    const runs = await launched.page.evaluate<PatchRun[]>(
      assemblePageScript([...PATCH_FUNCTIONS, patchRuns], patchRuns.name, [
        [...restored.map(([, patchCase]) => patchCase), kept]
      ])
    )
    restored.forEach(([name], index) => {
      const { before, patched, ended } = runs[index]
      expect(patched, name).not.toBe(before)
      expect(ended, name).toBe(before)
    })
    const ended = runs[restored.length].ended.split('; ').map((part) => part.replace(/;$/, ''))
    expect(ended.sort()).toEqual(['padding-left: 8px', 'padding-top: 2px'])
  } finally {
    await close(launched)
  }
})
