import { t } from '../renderer/src/strings/t'

// The one step of an item that changes only tests, run by a checker in place of the flow's skills.
export const TESTS_ONLY_STEP = 'tests-only'

// What the author sees for a step: its skill's name, or Moly's own name for the tests-only check.
export function stepName(step: string): string {
  return step === TESTS_ONLY_STEP ? t('work.panel.testsOnlyStep') : step
}
