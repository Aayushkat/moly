// @vitest-environment jsdom
import { createElement } from 'react'
import { expect, it, vi } from 'vitest'
import { ProjectSecrets } from '../../src/renderer/src/components/ProjectSecrets'
import { t } from '../../src/renderer/src/strings/t'
import {
  MAX_SECRET_NAME_CHARS,
  MAX_SECRET_VALUE_CHARS
} from '../../src/shared/project-secret-limits'
import type { Project, ProjectSecretStatus } from '../../src/shared/types'
import { button, change, click, flush, get, mockMoly, render } from '../fixtures/dom'

const project: Project = {
  id: 'p',
  spaceId: 's',
  name: 'Site',
  slug: 'site',
  repoPath: '/code/site',
  secrets: [
    { name: 'STRIPE_KEY', revision: 1 },
    { name: 'SENTRY_TOKEN', revision: 1 },
    { name: 'DATABASE_URL', revision: 1 }
  ],
  overrides: {}
}

function shown(value: Project = project): HTMLElement {
  return render(createElement(ProjectSecrets, { project: value })).container
}

function rowOf(container: HTMLElement, name: string): HTMLElement {
  return get(container, `div[role="group"][aria-label="${name}"]`)
}

const statuses: ProjectSecretStatus[] = [
  { name: 'STRIPE_KEY', status: 'set' },
  { name: 'SENTRY_TOKEN', status: 'missing' },
  { name: 'DATABASE_URL', status: 'unreadable' }
]

it('says "not tested" for every name until Test, then gives each state its own shape and words', async () => {
  const projectSecretStatus = vi.fn(async () => statuses)
  mockMoly({ projectSecretStatus })
  const container = shown()
  for (const { name } of project.secrets)
    expect(rowOf(container, name).textContent).toContain(t('projectSecrets.notTested'))
  expect(projectSecretStatus).not.toHaveBeenCalled()

  await click(button(container, t('projectSecrets.test')))
  expect(projectSecretStatus).toHaveBeenCalledWith('p')
  const shapes = statuses.map(({ name }) => {
    const row = rowOf(container, name)
    return [
      row.textContent,
      row
        .querySelector('svg')
        ?.getAttribute('class')
        ?.match(/lucide-[\w-]+/)?.[0]
    ]
  })
  expect(shapes.map(([text]) => text)).toEqual([
    expect.stringContaining(t('mcp.inKeychain')),
    expect.stringContaining(t('mcp.secretMissing')),
    expect.stringContaining(t('mcp.unread'))
  ])
  expect(new Set(shapes.map(([shape]) => shape)).size).toBe(3)
  expect(rowOf(container, 'SENTRY_TOKEN').textContent).toContain(t('projectSecrets.setValue'))
  expect(container.textContent).toContain(t('projectSecrets.tested'))
})

it('shows the checking state while Test runs and keeps Test off when there is nothing to test', async () => {
  let finish: (list: ProjectSecretStatus[]) => void = () => {}
  mockMoly({
    projectSecretStatus: () => new Promise<ProjectSecretStatus[]>((done) => (finish = done))
  })
  const container = shown()
  await click(button(container, t('projectSecrets.test')))
  expect(button(container, t('projectSecrets.testing')).disabled).toBe(true)
  expect(rowOf(container, 'STRIPE_KEY').textContent).toContain(t('mcp.checking'))
  finish(statuses)
  await flush()
  expect(button(container, t('projectSecrets.test')).disabled).toBe(false)

  const empty = shown({ ...project, secrets: [] })
  expect(button(empty, t('projectSecrets.test')).disabled).toBe(true)
  expect(empty.textContent).toContain(t('projectSecrets.empty'))
})

it('shows the refusal of a reserved name in the form and keeps what was typed', async () => {
  const refusal = t('projectSecrets.reservedName', { name: 'PATH' })
  const saveProjectSecret = vi.fn(async () => {
    throw new Error(refusal)
  })
  mockMoly({ saveProjectSecret })
  const container = shown()
  await click(button(container, t('projectSecrets.add')))
  await change(get(container, 'input[autocomplete="off"]'), 'PATH')
  const value = get(container, 'input[type="password"]')
  expect(value.autocomplete).toBe('new-password')
  await change(value, 'typed-value')
  await click(button(container, t('projectSecrets.save')))
  expect(saveProjectSecret).toHaveBeenCalledWith('p', 'PATH', 'typed-value')
  expect(get(container, 'p[role="alert"]').textContent).toBe(refusal)
  expect(get(container, 'input[type="password"]').value).toBe('typed-value')
})

async function fillAdd(container: HTMLElement, name: string, value: string): Promise<void> {
  await click(button(container, t('projectSecrets.add')))
  await change(get(container, 'input[autocomplete="off"]'), name)
  await change(get(container, 'input[type="password"]'), value)
  await click(button(container, t('projectSecrets.save')))
}

it('closes the form and drops the typed value after a save', async () => {
  const saveProjectSecret = vi.fn(async () => undefined)
  mockMoly({ saveProjectSecret })
  const container = shown()
  await fillAdd(container, 'RESEND_KEY', 'typed-value')
  expect(saveProjectSecret).toHaveBeenCalledWith('p', 'RESEND_KEY', 'typed-value')
  expect(container.querySelector('form')).toBeNull()
  expect(container.querySelector('input')).toBeNull()
  expect(container.textContent).not.toContain('typed-value')
})

it('marks a replaced secret as stored and closes its form', async () => {
  mockMoly({ saveProjectSecret: vi.fn(async () => undefined) })
  const container = shown()
  await click(button(container, t('projectSecrets.replaceName', { name: 'STRIPE_KEY' })))
  await change(get(container, 'input[type="password"]'), 'typed-value')
  await click(button(container, t('projectSecrets.save')))
  expect(container.querySelector('form')).toBeNull()
  expect(rowOf(container, 'STRIPE_KEY').textContent).toContain(t('mcp.inKeychain'))
})

it('refuses a name the project already has without saving', async () => {
  const saveProjectSecret = vi.fn(async () => undefined)
  mockMoly({ saveProjectSecret })
  const container = shown()
  await fillAdd(container, 'STRIPE_KEY', 'typed-value')
  expect(saveProjectSecret).not.toHaveBeenCalled()
  expect(get(container, 'p[role="alert"]').textContent).toBe(
    t('projectSecrets.nameTaken', { name: 'STRIPE_KEY' })
  )
  expect(get(container, 'input[type="password"]').value).toBe('typed-value')
})

it('refuses a name or a value over the limit before it reaches the IPC guard', async () => {
  const saveProjectSecret = vi.fn(async () => undefined)
  mockMoly({ saveProjectSecret })
  const container = shown()
  await fillAdd(container, 'N'.repeat(MAX_SECRET_NAME_CHARS + 1), 'typed-value')
  expect(get(container, 'p[role="alert"]').textContent).toBe(t('projectSecrets.badName'))
  await change(get(container, 'input[autocomplete="off"]'), 'LONG_VALUE')
  await change(get(container, 'input[type="password"]'), 'v'.repeat(MAX_SECRET_VALUE_CHARS + 1))
  await click(button(container, t('projectSecrets.save')))
  expect(get(container, 'p[role="alert"]').textContent).toBe(t('projectSecrets.longValue'))
  expect(saveProjectSecret).not.toHaveBeenCalled()
})

it('asks for a value before saving, and Replace opens with an empty field', async () => {
  const saveProjectSecret = vi.fn(async () => undefined)
  mockMoly({ saveProjectSecret })
  const container = shown()
  await click(button(container, t('projectSecrets.replaceName', { name: 'STRIPE_KEY' })))
  expect(get(container, 'input[type="password"]').value).toBe('')
  await click(button(container, t('projectSecrets.save')))
  expect(saveProjectSecret).not.toHaveBeenCalled()
  expect(get(container, 'p[role="alert"]').textContent).toBe(t('projectSecrets.emptyValue'))
})

it('drops the typed value when the form is cancelled', async () => {
  mockMoly({})
  const container = shown()
  await click(button(container, t('projectSecrets.add')))
  await change(get(container, 'input[type="password"]'), 'typed-value')
  await click(button(container, t('common.cancel')))
  expect(container.querySelector('form')).toBeNull()
  await click(button(container, t('projectSecrets.add')))
  expect(get(container, 'input[type="password"]').value).toBe('')
})

it('removes a secret only after the inline confirmation', async () => {
  const removeProjectSecret = vi.fn(async () => undefined)
  mockMoly({ removeProjectSecret })
  const container = shown()
  await click(button(container, t('projectSecrets.removeName', { name: 'STRIPE_KEY' })))
  expect(removeProjectSecret).not.toHaveBeenCalled()
  expect(container.textContent).toContain(t('projectSecrets.removeAsk', { name: 'STRIPE_KEY' }))
  await click(button(container, t('common.remove')))
  expect(removeProjectSecret).toHaveBeenCalledWith('p', 'STRIPE_KEY')
})

it('shows why a removal failed and keeps the confirmation open', async () => {
  const reason = t('projectSecrets.removeFailed', { name: 'STRIPE_KEY', reason: 'locked' })
  mockMoly({
    removeProjectSecret: async () => {
      throw new Error(reason)
    }
  })
  const container = shown()
  await click(button(container, t('projectSecrets.removeName', { name: 'STRIPE_KEY' })))
  await click(button(container, t('common.remove')))
  expect(get(container, 'p[role="alert"]').textContent).toBe(reason)
  expect(container.textContent).toContain(t('projectSecrets.removeAsk', { name: 'STRIPE_KEY' }))
})

it('keeps the other buttons off while a save is under way', async () => {
  let finish: () => void = () => {}
  mockMoly({
    saveProjectSecret: () => new Promise<undefined>((done) => (finish = () => done(undefined)))
  })
  const container = shown()
  await fillAdd(container, 'RESEND_KEY', 'typed-value')
  expect(button(container, t('projectSecrets.add')).disabled).toBe(true)
  expect(button(container, t('projectSecrets.removeName', { name: 'STRIPE_KEY' })).disabled).toBe(
    true
  )
  finish()
  await flush()
  expect(button(container, t('projectSecrets.add')).disabled).toBe(false)
})

it('says why Test failed', async () => {
  mockMoly({
    projectSecretStatus: async () => {
      throw new Error('locked')
    }
  })
  const container = shown()
  await click(button(container, t('projectSecrets.test')))
  expect(get(container, 'p[role="alert"]').textContent).toBe(
    t('projectSecrets.testFailed', { reason: 'locked' })
  )
  expect(rowOf(container, 'STRIPE_KEY').textContent).toContain(t('projectSecrets.notTested'))
})
