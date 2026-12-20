import type { PromptReceipt, PermissionRequest, Session } from '../../shared/types'
import { questionRefs, type BulkRecipient } from './board-model'
import { openQuestions } from './board-orchestrators'
import { errorMessage } from './format'
import { hideResult, type NeedsYou } from './needs-you'
import { fixPrompt, hidePull, type PullRow } from './pull-requests'
import { openDrafts, readDrafts, readKeys, withDraft, type ReplyDrafts } from './reply-drafts'
import { keepUnsent, noteWarning, run, showActionError, useMoly } from './store'
import { tEnglish } from './strings/t'

const DRAFTS = 'moly.board.replyDrafts'
const HIDDEN = 'moly.board.hiddenResults'

export function loadBoardAnswers(): void {
  useMoly.setState({
    replyDrafts: readDrafts(localStorage.getItem(DRAFTS)),
    hiddenResults: readKeys(localStorage.getItem(HIDDEN))
  })
}

function storeDrafts(replyDrafts: ReplyDrafts): void {
  useMoly.setState({ replyDrafts })
  localStorage.setItem(DRAFTS, JSON.stringify(replyDrafts))
}

// Runs once sessions, open requests and quick replies are known; orchestrator question drafts wait
// for orchestrators to load.
export function pruneReplyDrafts(): () => void {
  const prune = (): void => {
    const { state, requests, quickReplies, orchestrators, orchestratorsLoaded, replyDrafts } =
      useMoly.getState()
    if (!state) return
    const kept = openDrafts(
      replyDrafts,
      state.sessions,
      new Set(requests.map(({ requestId }) => requestId)),
      questionRefs(state.sessions, quickReplies),
      orchestratorsLoaded
        ? new Set(
            Object.values(orchestrators).flatMap((orchestrator) =>
              openQuestions(state, orchestrator).map(({ question }) => question.id)
            )
          )
        : null
    )
    if (Object.keys(kept).length < Object.keys(replyDrafts).length) storeDrafts(kept)
  }
  prune()
  return useMoly.subscribe((store, previous) => {
    if (
      store.state !== previous.state ||
      store.requests !== previous.requests ||
      store.quickReplies !== previous.quickReplies ||
      store.orchestrators !== previous.orchestrators ||
      store.orchestratorsLoaded !== previous.orchestratorsLoaded
    )
      prune()
  })
}

function setReplyError(key: string, message: string | null): void {
  useMoly.setState((store) => {
    const replyErrors = { ...store.replyErrors }
    if (message === null) delete replyErrors[key]
    else replyErrors[key] = message
    return { replyErrors }
  })
}

export function setReplyDraft(key: string, text: string): void {
  storeDrafts(withDraft(useMoly.getState().replyDrafts, key, text))
  setReplyError(key, null)
}

function storeHidden(hidden: string[]): void {
  useMoly.setState({ hiddenResults: hidden })
  localStorage.setItem(HIDDEN, JSON.stringify(hidden))
}

export function hideNeedsYou(row: NeedsYou): void {
  const { hiddenResults, state } = useMoly.getState()
  storeHidden(hideResult(hiddenResults, row, state?.sessions ?? []))
}

export function hidePullRow(row: PullRow): void {
  const { hiddenResults, pullRequests } = useMoly.getState()
  storeHidden(hidePull(hiddenResults, row.key, pullRequests))
}

export async function askToFix(row: PullRow, session: Session): Promise<void> {
  if (row.wait.kind !== 'fix') return
  const { warning } = await window.moly.sendPrompt(
    session.id,
    fixPrompt(row.pull, row.wait.reasons)
  )
  noteWarning(session.id, warning)
  useMoly.setState((store) => ({ askedPulls: { ...store.askedPulls, [row.key]: session.name } }))
}

// The draft is cleared once the reply reaches the session and stays, with a message, when it does
// not. A denial that failed after closing the card moves its reason to the session's composer. A
// reason that stayed queued because it could not be steered is sent, so it only warns.
export async function sendBoardReply(
  key: string,
  sessionId: string,
  text: string,
  denied: PermissionRequest | null
): Promise<void> {
  setReplyError(key, null)
  try {
    const { warning, steerError }: PromptReceipt = denied
      ? await window.moly.denyWithReason(sessionId, denied.requestId, text)
      : await window.moly.sendPrompt(sessionId, text)
    noteWarning(sessionId, warning)
    setReplyDraft(key, '')
    if (steerError) showActionError(sessionId, steerError)
  } catch (error) {
    const cardOpen = useMoly
      .getState()
      .requests.some(({ requestId }) => requestId === denied?.requestId)
    if (!denied || cardOpen) {
      setReplyError(key, errorMessage(error))
      return
    }
    setReplyDraft(key, '')
    keepUnsent(sessionId, text)
    showActionError(sessionId, errorMessage(error))
  }
}

export interface BulkFailure {
  recipient: BulkRecipient
  message: string
}

// Sends the text to every recipient once and says which ones it did not reach. A rejection from the
// main process counts as a failure whatever the recipient looked like when it was picked.
export async function replyToSessions(
  recipients: readonly BulkRecipient[],
  text: string,
  send: (sessionId: string, text: string) => Promise<PromptReceipt>
): Promise<BulkFailure[]> {
  const unique = [
    ...new Map(recipients.map((recipient) => [recipient.sessionId, recipient])).values()
  ]
  const results = await Promise.allSettled(
    unique.map(async ({ sessionId }) => {
      const { warning } = await send(sessionId, text)
      noteWarning(sessionId, warning)
    })
  )
  return results.flatMap((result, index) =>
    result.status === 'rejected'
      ? [{ recipient: unique[index], message: errorMessage(result.reason) }]
      : []
  )
}

export async function chooseReply(
  key: string,
  sessionId: string,
  questionId: string,
  index: number
): Promise<void> {
  setReplyError(key, null)
  try {
    const { warning } = await window.moly.sendQuickReply(sessionId, questionId, [index])
    noteWarning(sessionId, warning)
  } catch (error) {
    setReplyError(key, errorMessage(error))
  }
}

export function askToTryAgain(sessionId: string): void {
  run(
    window.moly
      .sendPrompt(sessionId, tEnglish('prompts.tryAgain'))
      .then(({ warning }) => noteWarning(sessionId, warning)),
    sessionId
  )
}
