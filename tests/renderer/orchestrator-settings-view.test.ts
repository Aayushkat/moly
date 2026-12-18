import { describe, expect, it } from 'vitest'
import {
  autopilotSummary,
  paceRunningLine,
  flowChoices,
  flowWarning,
  questionChoices,
  quietHoursChoices,
  quietKey,
  quietSpan,
  recheckAfterFixesChoices,
  runAllTestsChoices,
  macLimitChoices,
  tasksAtOnceChoices,
  shownCheck,
  toggledAskBefore
} from '../../src/renderer/src/orchestrator-settings-view'
import { newOrchestrator } from '../../src/shared/orchestrator/state'
import type { SkillFlow } from '../../src/shared/types'

const settings = newOrchestrator('p', []).settings

describe('autopilotSummary', () => {
  it('names the autopilot, where work comes from and the checks after a task', () => {
    expect(autopilotSummary(settings, null)).toBe(
      'Full autopilot · Tickets marked ready · No checks'
    )
    expect(
      autopilotSummary(
        {
          ...settings,
          autopilot: 'ask-me',
          takesWorkFrom: 'only-given',
          taskChecks: 'Build flow'
        },
        [{ id: 'f1', name: 'Build flow', skills: [], kind: 'code' }]
      )
    ).toBe('Ask me · Only what you give it · Checks: Build flow')
  })

  it('says no checks when the task check is missing or of the wrong kind', () => {
    const withCheck = { ...settings, taskChecks: 'Plan review' }
    const flows: SkillFlow[] = [{ id: 'p', name: 'Plan review', skills: [], kind: 'plan' }]
    expect(autopilotSummary(withCheck, flows)).toBe(
      'Full autopilot · Tickets marked ready · No checks'
    )
    expect(autopilotSummary(withCheck, [])).toBe(
      'Full autopilot · Tickets marked ready · No checks'
    )
  })
})

describe('shownCheck', () => {
  const flows: SkillFlow[] = [
    { id: 'b', name: 'Build flow', skills: [], kind: 'code' },
    { id: 'p', name: 'Plan review', skills: [], kind: 'plan' }
  ]
  it('keeps a name of the slot’s kind', () => {
    expect(shownCheck(flows, 'Build flow', 'code')).toBe('Build flow')
    expect(shownCheck(flows, 'Plan review', 'plan')).toBe('Plan review')
  })
  it('shows None for a name that is missing or of the other kind', () => {
    expect(shownCheck(flows, 'Build flow', 'plan')).toBeNull()
    expect(shownCheck(flows, 'Gone', 'code')).toBeNull()
    expect(shownCheck(flows, null, 'code')).toBeNull()
  })
  it('keeps the stored name until the flows are read', () => {
    expect(shownCheck(null, 'Build flow', 'plan')).toBe('Build flow')
  })
})

describe('runAllTestsChoices', () => {
  it('offers the three choices, the first the default', () => {
    expect(runAllTestsChoices()).toEqual([
      {
        value: 'stops-and-every-10',
        label: 'When the work stops and every 10 tasks',
        line: 'Default'
      },
      { value: 'stops', label: 'When the work stops', line: null },
      { value: 'off', label: 'Off', line: 'Work goes to GitHub without the whole suite' }
    ])
  })
})

describe('recheckAfterFixesChoices', () => {
  it('offers changes only, full and off, the first the default', () => {
    expect(recheckAfterFixesChoices()).toEqual([
      { value: 'changes', label: 'Changes only', line: 'Default · Only what the fixes changed' },
      { value: 'full', label: 'Full', line: 'The whole task again' },
      { value: 'off', label: 'Off', line: "Fixes go straight to the project's tests" }
    ])
  })
})

describe('macLimitChoices', () => {
  it('offers Auto first, then the numbers and Unlimited', () => {
    expect(macLimitChoices('auto').map(({ value }) => value)).toEqual([
      'auto',
      1,
      2,
      3,
      4,
      6,
      8,
      10,
      null
    ])
    expect(macLimitChoices(5).map(({ value }) => value)).toContain(5)
  })
})

describe('tasksAtOnceChoices', () => {
  it('offers one to ten and Unlimited with a plain line where it matters', () => {
    expect(tasksAtOnceChoices('auto')).toEqual([
      { value: 'auto', label: 'Auto', line: 'Default' },
      { value: 1, label: '1 at a time', line: 'One after another, lightest on your plan' },
      { value: 2, label: '2 at a time', line: null },
      { value: 3, label: '3 at a time', line: null },
      { value: 4, label: '4 at a time', line: null },
      { value: 6, label: '6 at a time', line: null },
      { value: 8, label: '8 at a time', line: null },
      { value: 10, label: '10 at a time', line: null },
      {
        value: null,
        label: 'Unlimited',
        line: 'Fastest, spends your plan limits fastest. Holds back only while the Mac is busy or its memory is full.'
      }
    ])
  })

  it('keeps a number set elsewhere in its place', () => {
    expect(tasksAtOnceChoices(5).map(({ value }) => value)).toEqual([
      'auto',
      1,
      2,
      3,
      4,
      5,
      6,
      8,
      10,
      null
    ])
  })
})

describe('quietHoursChoices', () => {
  it('offers 22:00–08:00 by default, an hour later, or none, and keeps a span set elsewhere', () => {
    expect(quietHoursChoices(settings.quietHours)).toEqual([
      { value: '22:00-08:00', label: '22:00–08:00', line: 'Default' },
      { value: '23:00-07:00', label: '23:00–07:00', line: null },
      { value: null, label: 'Off', line: 'The time runs day and night' }
    ])
    expect(quietHoursChoices({ from: '21:30', to: '06:00' }).map(({ value }) => value)).toEqual([
      '22:00-08:00',
      '23:00-07:00',
      '21:30-06:00',
      null
    ])
  })

  it('reads a choice back as the span it names', () => {
    expect(quietSpan(quietKey({ from: '23:00', to: '07:00' }))).toEqual({
      from: '23:00',
      to: '07:00'
    })
    expect(quietSpan(quietKey(null))).toBeNull()
  })
})

describe('questionChoices', () => {
  it('offers an hour, four hours or waiting for the author', () => {
    expect(questionChoices(240)).toEqual([
      { value: 60, label: 'After 1 hour', line: 'The agent takes its suggestion after an hour' },
      { value: 240, label: 'After 4 hours', line: 'Default' },
      { value: null, label: 'Never, wait for me', line: 'Only that task waits until you answer' }
    ])
  })

  it('keeps a time set elsewhere, in minutes when it is not whole hours', () => {
    expect(questionChoices(90).map(({ value, label }) => [value, label])).toEqual([
      [60, 'After 1 hour'],
      [90, 'After 90 minutes'],
      [240, 'After 4 hours'],
      [null, 'Never, wait for me']
    ])
  })
})

describe('flowChoices', () => {
  const flows: SkillFlow[] = [
    {
      id: 'f1',
      name: 'Build flow',
      skills: ['lean-review', 'clarity-review'],
      kind: 'code'
    },
    { id: 'f2', name: 'Quick', skills: ['lean-review'], kind: 'code' },
    { id: 'f3', name: 'Plan review', skills: ['plan-check'], kind: 'plan' }
  ]

  it('offers None first, then the flows of the slot’s kind with their skills in order', () => {
    expect(flowChoices(flows, 'code', 'Only the tests')).toEqual([
      { value: null, label: 'None', line: 'Only the tests' },
      { value: 'Build flow', label: 'Build flow', line: 'lean-review → clarity-review' },
      { value: 'Quick', label: 'Quick', line: 'lean-review' }
    ])
    expect(flowChoices(flows, 'plan', 'No plan check').map(({ value }) => value)).toEqual([
      null,
      'Plan review'
    ])
  })

  it('offers no plan presets when there are none', () => {
    expect(flowChoices([flows[0]], 'plan', 'No plan check').map(({ value }) => value)).toEqual([
      null
    ])
  })
})

describe('flowWarning', () => {
  const flows: SkillFlow[] = [
    { id: 'f1', name: 'Build flow', skills: [], kind: 'code' },
    { id: 'f3', name: 'Plan review', skills: [], kind: 'plan' }
  ]
  it('is silent for None and for a preset of the right kind', () => {
    expect(flowWarning(flows, null, 'plan')).toBeNull()
    expect(flowWarning(flows, 'Plan review', 'plan')).toBeNull()
  })
  it('says a preset is no longer in Skill Manager', () => {
    expect(flowWarning(flows, 'Gone', 'code')).toBe(
      '“Gone” is no longer in Skill Manager. Choose another preset, or None.'
    )
  })
  it('says a preset is of the other kind', () => {
    expect(flowWarning(flows, 'Build flow', 'plan')).toBe(
      '“Build flow” is not a plan review preset. Choose another preset, or None.'
    )
    expect(flowWarning(flows, 'Plan review', 'code')).toBe(
      '“Plan review” is not a code review preset. Choose another preset, or None.'
    )
  })
})

describe('toggledAskBefore', () => {
  it('turns one reason off or back on, keeping the order of the list', () => {
    expect(toggledAskBefore(['deleting-data', 'payments'], 'payments')).toEqual(['deleting-data'])
    expect(toggledAskBefore(['payments'], 'deleting-data')).toEqual(['deleting-data', 'payments'])
  })
})

describe('paceRunningLine', () => {
  it('reports zero, one and multiple running tasks without a hold', () => {
    expect(paceRunningLine(0, null)).toBe('0 tasks running now')
    expect(paceRunningLine(1, null)).toBe('1 task running now')
    expect(paceRunningLine(3, null)).toBe('3 tasks running now')
  })

  it.each([
    ['tasksAtOnce', 'the limit for this project'],
    ['thisMac', 'the limit for the whole Mac'],
    ['memory', 'the Mac’s memory is full'],
    ['load', 'the Mac is busy']
  ] as const)('names the %s hold in words', (held, reason) => {
    expect(paceRunningLine(2, held)).toBe(`2 tasks running now · More wait: ${reason}.`)
  })
})
