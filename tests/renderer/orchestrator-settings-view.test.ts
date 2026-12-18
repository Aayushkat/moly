import { describe, expect, it } from 'vitest'
import {
  autopilotSummary,
  paceRunningLine,
  checksSkillsPage,
  flowChoices,
  questionChoices,
  quietHoursChoices,
  quietKey,
  quietSpan,
  recheckAfterFixesChoices,
  runAllTestsChoices,
  macLimitChoices,
  tasksAtOnceChoices,
  toggledAskBefore
} from '../../src/renderer/src/orchestrator-settings-view'
import { newOrchestrator } from '../../src/shared/orchestrator/state'

const settings = newOrchestrator('p', []).settings

describe('autopilotSummary', () => {
  it('names the autopilot, where work comes from and the checks after a task', () => {
    expect(autopilotSummary(settings)).toBe('Full autopilot · Tickets marked ready · No checks')
    expect(
      autopilotSummary({
        ...settings,
        autopilot: 'ask-me',
        takesWorkFrom: 'only-given',
        taskChecks: 'Build flow'
      })
    ).toBe('Ask me · Only what you give it · Checks: Build flow')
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
  const flows = [
    { id: 'f1', name: 'Build flow', skills: ['lean-review', 'clarity-review'] },
    { id: 'f2', name: 'Quick', skills: ['lean-review'] }
  ]

  it('offers no checks first, then every skill flow with its skills in order', () => {
    expect(flowChoices(flows, null, 'Plans start without a check')).toEqual([
      { value: null, label: 'None', line: 'Plans start without a check' },
      { value: 'Build flow', label: 'Build flow', line: 'lean-review → clarity-review' },
      { value: 'Quick', label: 'Quick', line: 'lean-review' }
    ])
  })

  it('keeps a chosen flow that is no longer in Skill Manager, saying so', () => {
    expect(flowChoices(flows, 'Gone', 'None').at(-1)).toEqual({
      value: 'Gone',
      label: 'Gone',
      line: 'No longer in Skill Manager'
    })
  })
})

describe('toggledAskBefore', () => {
  it('turns one reason off or back on, keeping the order of the list', () => {
    expect(toggledAskBefore(['deleting-data', 'payments'], 'payments')).toEqual(['deleting-data'])
    expect(toggledAskBefore(['payments'], 'deleting-data')).toEqual(['deleting-data', 'payments'])
  })
})

describe('checksSkillsPage', () => {
  const flows = [
    { id: 'build', name: 'Build flow', skills: [] },
    { id: 'plan', name: 'Plan review', skills: [] }
  ]
  it('opens the one flow the checks name, in either or both places', () => {
    expect(checksSkillsPage(flows, { planChecks: 'Plan review', taskChecks: null })).toBe(
      'flow:plan'
    )
    expect(checksSkillsPage(flows, { planChecks: null, taskChecks: 'Build flow' })).toBe(
      'flow:build'
    )
    expect(checksSkillsPage(flows, { planChecks: 'Build flow', taskChecks: 'Build flow' })).toBe(
      'flow:build'
    )
  })
  it('opens the list for two flows, none, or a flow no longer found', () => {
    expect(checksSkillsPage(flows, { planChecks: 'Plan review', taskChecks: 'Build flow' })).toBe(
      'flows'
    )
    expect(checksSkillsPage(flows, { planChecks: null, taskChecks: null })).toBe('flows')
    expect(checksSkillsPage(flows, { planChecks: null, taskChecks: 'Gone' })).toBe('flows')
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
