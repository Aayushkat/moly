import { isRecord } from '../../shared/record'

export function isOperatorQuestion(title: string, input: unknown): boolean {
  return (
    /AskUserQuestion|request_user_input|ask_user_question|Asking for your input/.test(title) ||
    (isRecord(input) &&
      Array.isArray(input.questions) &&
      input.questions.some(
        (question) => isRecord(question) && typeof question.question === 'string'
      ))
  )
}

export function operatorQuestionText(title: string, input: unknown): string {
  if (isRecord(input) && Array.isArray(input.questions)) {
    for (const question of input.questions) {
      if (isRecord(question) && typeof question.question === 'string') return question.question
    }
  }
  return title
}
