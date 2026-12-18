import { expect, it } from 'vitest'
import {
  concreteChoices,
  offerOf,
  pickerLabel,
  type SelectOption
} from '../../src/shared/config-options'

function model(currentValue: string, description?: string): SelectOption {
  return {
    id: 'model',
    type: 'select',
    name: 'Model',
    currentValue,
    options: [
      { value: 'default', name: 'Default (recommended)', description },
      { value: 'opus', name: 'Opus 5.5' }
    ]
  }
}

const effort: SelectOption = {
  id: 'effort',
  type: 'select',
  name: 'Effort',
  currentValue: 'medium',
  options: [
    { value: 'default', name: 'Default' },
    { value: 'medium', name: 'Medium' }
  ]
}

it.each([
  {
    case: 'uses saved model and effort names while reconnecting',
    model: null,
    effort: null,
    saved: 'Saved model',
    savedEffort: 'High',
    expected: { name: 'Saved model', effortName: 'High' }
  },
  {
    case: 'uses the reported model and effort names',
    savedEffort: 'High',
    model: model('opus'),
    effort,
    saved: 'Old model',
    expected: { name: 'Opus 5.5', effortName: 'Medium' }
  },
  {
    case: 'uses the unresolved default description before the saved name',
    model: model('default', 'Opus 5.5'),
    effort,
    saved: 'Old model',
    expected: { name: 'Opus 5.5', effortName: 'Medium' }
  },
  {
    case: 'uses the saved name when the default has no description',
    model: model('default'),
    effort: null,
    saved: 'Saved model',
    expected: { name: 'Saved model', effortName: null }
  },
  {
    case: 'leaves unresolved defaults unnamed when no name is available',
    savedEffort: 'High',
    model: model('default'),
    effort: { ...effort, currentValue: 'default' },
    saved: null,
    expected: { name: null, effortName: null }
  },
  {
    case: 'uses the saved name while offline',
    model: null,
    effort: null,
    saved: 'Saved model',
    expected: { name: 'Saved model', effortName: null }
  },
  {
    case: 'uses the saved name for an unlisted model value',
    model: model('alias'),
    effort: null,
    saved: 'Saved model',
    expected: { name: 'Saved model', effortName: null }
  },
  {
    case: 'falls back to an unlisted model value',
    model: model('alias'),
    effort: null,
    saved: null,
    expected: { name: 'alias', effortName: null }
  },
  {
    case: 'shows effort without a model',
    model: null,
    effort,
    saved: null,
    expected: { name: null, effortName: 'Medium' }
  }
])('$case', ({ model, effort, saved, savedEffort, expected }) => {
  expect(pickerLabel(model, effort, saved, savedEffort ?? null)).toEqual(expected)
})

it('filters unresolved defaults from grouped and ungrouped choices', () => {
  expect(concreteChoices(model('opus'))).toEqual([{ value: 'opus', name: 'Opus 5.5' }])
  const option: SelectOption = {
    ...model('opus'),
    options: [
      {
        group: 'models',
        name: 'Models',
        options: [
          { value: 'default', name: 'Default (recommended)' },
          { value: 'opus', name: 'Opus 5.5' }
        ]
      }
    ]
  }
  expect(concreteChoices(option)).toEqual([{ value: 'opus', name: 'Opus 5.5' }])
})

it('remembers the concrete models and efforts an agent offers, without the default', () => {
  expect(
    offerOf(
      [
        { ...model('opus', 'Opus 5.5 · recommended'), category: 'model' },
        { ...effort, category: 'thought_level' },
        {
          id: 'mode',
          type: 'select',
          name: 'Mode',
          category: 'mode',
          currentValue: 'a',
          options: [{ value: 'a', name: 'A' }]
        }
      ],
      undefined
    )
  ).toEqual({
    models: [{ value: 'opus', name: 'Opus 5.5' }],
    efforts: [{ value: 'medium', name: 'Medium' }]
  })
})

it('keeps the saved list of a kind the options do not name', () => {
  const saved = {
    models: [{ value: 'opus', name: 'Opus 5.5' }],
    efforts: [{ value: 'high', name: 'High' }]
  }
  expect(offerOf([{ ...model('opus'), category: 'model' }], saved)).toEqual(saved)
  expect(offerOf([], saved)).toEqual(saved)
  expect(offerOf([], undefined)).toEqual({ models: [], efforts: [] })
})
