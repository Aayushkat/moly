// @vitest-environment jsdom
import { createElement } from 'react'
import { expect, it } from 'vitest'
import { defaultState } from '../../src/main/store'
import { t } from '../../src/renderer/src/strings/t'
import { Sidebar } from '../../src/renderer/src/components/Sidebar'
import { useMoly } from '../../src/renderer/src/store'
import { mockMoly, render, stubResizeObserver, stubScrollIntoView } from '../fixtures/dom'

it.each([false, true])('distinguishes same-named sidebar projects (collapsed: %s)', (collapsed) => {
  mockMoly({})
  const state = defaultState()
  state.spaces.push({ ...state.spaces[0], id: 'other', name: 'Other' })
  state.settings.sidebarCollapsed = collapsed
  state.projects = ['/work/app', '/personal/app', '/code/notes-app'].map((repoPath, index) => ({
    id: String(index),
    spaceId: state.spaces[0].id,
    name: index === 2 ? 'notes-app' : 'app',
    slug: 'app',
    repoPath,
    secrets: [],
    overrides: {}
  }))
  stubResizeObserver()
  stubScrollIntoView()
  useMoly.setState({ state, emptySpaceId: state.spaces[0].id })
  const html = render(createElement(Sidebar, { state })).container.innerHTML
  expect(html).toContain('title="work/app"')
  expect(html).toContain('title="personal/app"')
  expect(html).not.toContain(`· ${state.spaces[0].name}`)
  if (collapsed) {
    expect(html).toContain('aria-label="notes-app"')
    expect(html).toContain('>WA<')
    expect(html).toContain('>PA<')
  } else {
    expect(html).toContain(`aria-label="${t('sidebar.addTask', { project: 'notes-app' })}"`)
  }
})
