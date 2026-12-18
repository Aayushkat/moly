import type { SessionConfigOption, SessionConfigSelectOption } from '@agentclientprotocol/sdk'
import type { AgentChoice, AgentOffer } from './types'

// Adapters without a recommended value report this unresolved default.
export const DEFAULT_VALUE = 'default'

export type SelectOption = Extract<SessionConfigOption, { type: 'select' }>

// claude-agent-acp offers Fast mode as an on/off select to clients without boolean options, and
// only while the session's model has one.
export const FAST_OPTION = 'fast'

export function selectById(options: SessionConfigOption[], id: string): SelectOption | null {
  return (
    options.find(
      (option): option is SelectOption => option.type === 'select' && option.id === id
    ) ?? null
  )
}

export function offersChoice(options: SessionConfigOption[], id: string, value: string): boolean {
  const option = selectById(options, id)
  return option !== null && choicesOf(option).some((choice) => choice.value === value)
}

// Both pinned adapters tag the model picker "model" and effort "thought_level"; the ids differ.
export function selectByCategory(
  options: SessionConfigOption[],
  category: 'model' | 'thought_level' | 'mode'
): SelectOption | null {
  return (
    options.find(
      (option): option is SelectOption => option.type === 'select' && option.category === category
    ) ?? null
  )
}

export function choicesOf(option: SelectOption): SessionConfigSelectOption[] {
  return option.options.flatMap((entry) => ('group' in entry ? entry.options : [entry]))
}

export function selectedName(option: SelectOption | null): string | null {
  if (!option) return null
  return choicesOf(option).find((choice) => choice.value === option.currentValue)?.name ?? null
}

export function modelNameOf(options: SessionConfigOption[]): string | null {
  return selectedName(selectByCategory(options, 'model'))
}

export function effortNameOf(options: SessionConfigOption[]): string | null {
  const effort = selectByCategory(options, 'thought_level')
  return effort?.currentValue === DEFAULT_VALUE ? null : selectedName(effort)
}

export function modeOf(options: SessionConfigOption[]): string | null {
  return currentValueOf(selectByCategory(options, 'mode'))
}

export function currentValueOf(option: SelectOption | null): string | null {
  return option?.currentValue ?? null
}

export function concreteChoices(option: SelectOption): SessionConfigSelectOption[] {
  return choicesOf(option).filter((choice) => choice.value !== DEFAULT_VALUE)
}

export function pickerLabel(
  model: SelectOption | null,
  effort: SelectOption | null,
  modelName: string | null,
  savedEffortName: string | null
): { name: string | null; effortName: string | null } {
  // A model set by value, such as a launch alias, may not be among the offered choices.
  const name =
    model?.currentValue === DEFAULT_VALUE
      ? (choicesOf(model).find((choice) => choice.value === DEFAULT_VALUE)?.description ??
        modelName)
      : (selectedName(model) ?? modelName ?? currentValueOf(model))
  const effortName = effort
    ? effort.currentValue === DEFAULT_VALUE
      ? null
      : selectedName(effort)
    : savedEffortName
  return { name, effortName }
}

// A list the options leave empty keeps its saved one: effort exists only for some models, and an
// update may name neither.
export function offerOf(options: SessionConfigOption[], saved: AgentOffer | undefined): AgentOffer {
  const models = concreteListOf(selectByCategory(options, 'model'))
  const efforts = concreteListOf(selectByCategory(options, 'thought_level'))
  return {
    models: models.length ? models : (saved?.models ?? []),
    efforts: efforts.length ? efforts : (saved?.efforts ?? [])
  }
}

function concreteListOf(option: SelectOption | null): AgentChoice[] {
  return option ? concreteChoices(option).map(({ value, name }) => ({ value, name })) : []
}
