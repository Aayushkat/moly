// @vitest-environment jsdom
import { createElement } from 'react'
import { expect, it } from 'vitest'
import { weekDash } from '../../src/renderer/src/usage-bar'
import { UsageBar } from '../../src/renderer/src/UsageBar'
import { ContextBar } from '../../src/renderer/src/components/ContextBar'
import { render } from '../fixtures/dom'

it('renders nothing when usage is missing, even with a pace marker', () => {
  const { container } = render(
    createElement(UsageBar, { label: 'Usage', percent: undefined, pace: 50 })
  )
  expect(container.childElementCount).toBe(0)
})

it('keeps zero usage as a meter', () => {
  const { container } = render(createElement(UsageBar, { label: 'Usage', percent: 0 }))
  expect(container.querySelector('[role="meter"]')?.getAttribute('aria-valuenow')).toBe('0')
})

it('keeps context visible with a decorative bar beside its percentage', () => {
  const { container } = render(
    createElement(ContextBar, { fraction: 0.4, barWidth: 'w-14', className: '' })
  )
  expect(container.textContent).toContain('40%')
  expect(container.querySelector('.bar > span')?.getAttribute('style')).toBe('width: 40%;')
  expect(container.querySelector('.bar')?.getAttribute('aria-hidden')).toBe('true')
  expect(container.querySelector('[role="meter"]')).toBeNull()
})

it('fills week segments in order by the percent used, seven at the end', () => {
  expect(weekDash(0)).toBe('0 70')
  expect(weekDash(50)).toBe('7.8 2.2 7.8 2.2 7.8 2.2 5 5 0 70')
  expect(weekDash(100)).toBe(`${'7.8 2.2 '.repeat(7)}0 70`)
  expect(weekDash(140)).toBe(weekDash(100))
})
