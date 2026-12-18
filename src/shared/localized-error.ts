import { t, tEnglish, type StringKey, type Vars } from '../renderer/src/strings/t'

// Variables that are strings themselves are given as a function of the translator, so the
// English text never carries a translated word.
type LocalizedVars = Vars | ((say: typeof t) => Vars)

// For an error both the author and an agent can hit: the author reads it in Moly's language,
// an agent reads `english`, so agents always work in English.
export class LocalizedError extends Error {
  readonly english: string

  constructor(key: StringKey, vars: LocalizedVars = {}, options?: ErrorOptions) {
    const varsFor = (say: typeof t): Vars => (typeof vars === 'function' ? vars(say) : vars)
    super(t(key, varsFor(t)), options)
    this.english = tEnglish(key, varsFor(tEnglish))
  }
}

export function agentErrorText(error: Error): string {
  return error instanceof LocalizedError ? error.english : error.message
}

export class CommandRefusal extends Error {}

export class CommandUnavailable extends Error {}
