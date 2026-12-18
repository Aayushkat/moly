import { describe, expect, it } from 'vitest'
import { defaultState } from '../../src/main/store'
import { projectPreviewAddress, showsInPreview } from '../../src/shared/orchestrator/try-it'
import type { AppState, Session } from '../../src/shared/types'
import { sessionOf, taskOf } from '../fixtures/session'

function saved(id: string, url: string | null, lastActiveAt: string): Session {
  return sessionOf(id, {
    lastActiveAt,
    preview: { url, device: null, open: false, placement: 'panel' }
  })
}

function stateWith(sessions: Session[], projectId = 'project'): AppState {
  return {
    ...defaultState(),
    tasks: sessions.map(({ taskId }) => taskOf(taskId, { projectId })),
    sessions
  }
}

describe('showsInPreview', () => {
  it('takes markup, styles, page assets and front-end scripts', () => {
    for (const path of [
      'src/App.tsx',
      'index.html',
      'src/styles/main.css',
      'public/logo.svg',
      'src/renderer/src/strings/en.ts',
      'src/hooks/useCart.ts',
      'src/main.ts'
    ])
      expect(showsInPreview(path), path).toBe(true)
  })

  it('leaves out back-end code, config, docs, root files and tests', () => {
    for (const path of [
      'src/main/orchestrator/work.ts',
      'server/api.ts',
      'cmd/api/main.go',
      'package.json',
      'vite.config.ts',
      'eslint.config.js',
      'README.md',
      'src/env.d.ts',
      'tests/renderer/rows.test.ts',
      'src/components/Button.test.tsx',
      'e2e/panel.spec.ts'
    ])
      expect(showsInPreview(path), path).toBe(false)
  })
})

describe('projectPreviewAddress', () => {
  it("is the web page last saved in a session of the project's", () => {
    const state = stateWith([
      saved('old', 'http://localhost:3000/', '2026-11-08T12:00:00.000Z'),
      saved('new', 'http://localhost:5173/', '2026-11-09T12:00:00.000Z'),
      saved('blank', 'about:blank', '2026-11-10T12:00:00.000Z')
    ])
    expect(projectPreviewAddress(state, 'project')).toBe('http://localhost:5173/')
  })

  it('is null with no saved page, or a page saved in another project', () => {
    expect(
      projectPreviewAddress(stateWith([saved('a', null, '2026-11-08T12:00:00.000Z')]), 'project')
    ).toBeNull()
    const other = stateWith([saved('a', 'http://localhost:5173/', '2026-11-08T12:00:00.000Z')], 'x')
    expect(projectPreviewAddress(other, 'project')).toBeNull()
  })
})
