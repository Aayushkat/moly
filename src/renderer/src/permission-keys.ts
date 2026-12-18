import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { pickOptionId } from '../../shared/permissions'
import type { PermissionRequest } from '../../shared/types'
import { isTextEntry } from './dom'
import { run } from './store'
import { t } from './strings/t'

type KeyPress = Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'repeat'>

interface AnswerKeys {
  allow: string
  deny: string
}

const chatKeys = (): AnswerKeys => ({
  allow: t('permission.allowKey'),
  deny: t('permission.denyKey')
})

// A sends the allow option and D the reject option; undefined means the key answers nothing. A held
// key repeats, and its repeats would answer the next request the moment its card appears.
export function optionForKey(
  event: KeyPress,
  allow: string | null,
  reject: string | null,
  keys: AnswerKeys = chatKeys()
): string | null | undefined {
  if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return undefined
  const key = event.key.toUpperCase()
  if (key === keys.allow && allow) return allow
  return key === keys.deny ? reject : undefined
}

// A and D answer the row that has focus.
export function answerPermissionKey(
  request: PermissionRequest | null | undefined
): (event: ReactKeyboardEvent<HTMLElement>) => void {
  return (event) => {
    if (!request || isTextEntry(event.target)) return
    const optionId = optionForKey(
      event,
      pickOptionId(request.options, 'allow'),
      pickOptionId(request.options, 'reject')
    )
    if (optionId === undefined) return
    event.preventDefault()
    run(window.moly.respondPermission(request.requestId, optionId), request.sessionId)
  }
}
