// @vitest-environment jsdom
import { act, createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { SkillsScreen } from '../../src/renderer/src/components/skills/SkillsScreen'
import { button, click, flush, mockMoly, render, stubResizeObserver } from '../fixtures/dom'
import { target } from '../fixtures/skills'
import { useMoly } from '../../src/renderer/src/store'

const read = vi.fn(),
  save = vi.fn(),
  place = vi.fn()
beforeEach(() => {
  stubResizeObserver()
  vi.resetAllMocks()
  useMoly.setState({ ...useMoly.getInitialState(), skillsPage: 'library' }, true)
  read.mockResolvedValue([
    {
      path: 'SKILL.md',
      before: '## Steps\nOld',
      after: '## Steps\nNew',
      beforeMode: false,
      afterMode: false
    },
    {
      path: 'refs/new.md',
      before: null,
      after: '<script>unsafe</script>',
      beforeMode: false,
      afterMode: false
    }
  ])
  save.mockResolvedValue({ updated: 2, edited: [], failed: [] })
  place.mockResolvedValue({ state: 'current', skipped: [], path: '/base/s' })
  mockMoly({
    readSkills: async () => ({
      presets: [],
      skillFlows: [],
      packs: [],
      packErrors: [],
      skills: [
        { name: 's', description: 'Skill', tags: [], source: { kind: 'folder', path: '/source' } }
      ],
      scopes: [
        {
          scope: { kind: 'base' },
          label: 'Base',
          targets: [target('base:claude', 'claude', '/base', { s: 'edited' })]
        }
      ]
    }),
    readSkillEdits: read,
    saveSkillEdits: save,
    placeSkill: place
  })
})
async function show(): Promise<HTMLDivElement> {
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'Base'))
  await click(container.querySelector('[role="switch"]') as HTMLButtonElement)
  return container
}
it('shows the prototype title, explanation, file-by-file diff and three decisions with safe text', async () => {
  const container = await show()
  expect(read).toHaveBeenCalledWith('s', 'base:claude')
  const dialog = container.querySelector('dialog')
  for (const text of [
    's was edited in Base · Claude',
    'library → Base',
    'SKILL.md',
    'refs/new.md',
    '- Old',
    '+ New'
  ])
    expect(dialog?.textContent).toContain(text)
  expect(dialog?.querySelector('script')).toBeNull()
  expect(button(container, 'Replace with library').classList.contains('btn-primary')).toBe(true)
  await click(button(container, 'Keep the edit'))
  expect(container.querySelector('dialog')).toBeNull()
  expect(save).not.toHaveBeenCalled()
  expect(place).not.toHaveBeenCalled()
})
it('replaces only after the explicit decision', async () => {
  const container = await show()
  await click(button(container, 'Replace with library'))
  expect(place).toHaveBeenCalledWith('s', 'base:claude', true)
  expect(container.querySelector('dialog')).toBeNull()
  expect(container.textContent).toContain('Replaced. Your edit is in .molylab-trash')
})
it('saves in one step, disables decisions during the write and reports refresh failures', async () => {
  const saving = Promise.withResolvers<Awaited<ReturnType<Window['moly']['saveSkillEdits']>>>()
  save.mockReturnValueOnce(saving.promise)
  const container = await show()
  await click(button(container, 'Save as library version'))
  expect(save).toHaveBeenCalledWith('s', 'base:claude')
  expect(button(container, 'Keep the edit').disabled).toBe(true)
  act(() =>
    container.querySelector('dialog')?.dispatchEvent(new Event('cancel', { cancelable: true }))
  )
  expect(container.querySelector('dialog')).not.toBeNull()
  await act(async () =>
    saving.resolve({
      updated: 1,
      edited: ['/other'],
      failed: [{ path: '/failed', message: 'Read only' }]
    })
  )
  expect(container.querySelector('dialog')).toBeNull()
  expect(container.textContent).toContain('s saved to the library from this copy: 1 copy refreshed')
  expect(container.textContent).toContain('1 edited copy needs a decision')
  expect(container.textContent).not.toContain('/other')
  expect(container.textContent).toContain('Read only')
})
it('keeps the dialog open when a save fails', async () => {
  const container = await show()
  save.mockRejectedValueOnce(new Error('Cannot save'))
  await click(button(container, 'Save as library version'))
  expect(container.querySelector('dialog')?.textContent).toContain('Cannot save')
})
it.each([true, false])(
  'renders executable change to %s as a diff row without boolean text',
  async (afterMode) => {
    read.mockResolvedValueOnce([
      { path: 'script', before: 'run', after: 'run', beforeMode: !afterMode, afterMode }
    ])
    const container = await show()
    const rows = container.querySelectorAll('.skill-diff pre div')
    expect(rows).toHaveLength(1)
    expect(rows[0].textContent).toBe(afterMode ? 'Made executable' : 'No longer executable')
  }
)
it('reports plural refresh and edited counts without exposing edited paths', async () => {
  save.mockResolvedValueOnce({ updated: 2, edited: ['/one', '/two'], failed: [] })
  const container = await show()
  await click(button(container, 'Save as library version'))
  expect(container.textContent).toContain(
    's saved to the library from this copy: 2 copies refreshed'
  )
  expect(container.textContent).toContain('2 edited copies need a decision')
  expect(container.textContent).not.toContain('/one')
  expect(container.textContent).not.toContain('Copies still needing attention')
})

it('shows changed large file summaries as removed and added rows', async () => {
  const before = 'File changed is too large to preview. 1048577 bytes; digest: ' + 'a'.repeat(64)
  const after = 'File changed is too large to preview. 1048577 bytes; digest: ' + 'b'.repeat(64)
  read.mockResolvedValueOnce([
    { path: 'changed', before, after, beforeMode: false, afterMode: false }
  ])
  const container = await show()
  expect(container.querySelector('.skill-diff .removed')?.textContent).toBe(`- ${before}`)
  expect(container.querySelector('.skill-diff .added')?.textContent).toBe(`+ ${after}`)
})

it('renders omitted lines as an unprefixed note', async () => {
  read.mockResolvedValueOnce([
    {
      path: 'large',
      before: null,
      after: 'line\n'.repeat(10000),
      beforeMode: false,
      afterMode: false
    }
  ])
  const container = await show()
  expect(container.querySelector('.skill-diff .note')?.textContent).toBe('9000 lines omitted.')
})
