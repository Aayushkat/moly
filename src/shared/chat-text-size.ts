export const CHAT_TEXT_MIN = 80
export const CHAT_TEXT_MAX = 200
export const CHAT_TEXT_STEP = 10
export const CHAT_TEXT_DEFAULT = 100

export const CHAT_TEXT_ACTIONS = ['chatTextIncrease', 'chatTextDecrease', 'chatTextReset'] as const
export type ChatTextAction = (typeof CHAT_TEXT_ACTIONS)[number]
export const isChatTextAction = (action: string): action is ChatTextAction =>
  CHAT_TEXT_ACTIONS.includes(action as ChatTextAction)

export function validChatTextSize(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    value >= CHAT_TEXT_MIN &&
    value <= CHAT_TEXT_MAX &&
    value % CHAT_TEXT_STEP === 0
  )
}

export function nextChatTextSize(current: number, action: ChatTextAction): number {
  return action === 'chatTextReset'
    ? CHAT_TEXT_DEFAULT
    : Math.max(
        CHAT_TEXT_MIN,
        Math.min(
          CHAT_TEXT_MAX,
          current + (action === 'chatTextIncrease' ? CHAT_TEXT_STEP : -CHAT_TEXT_STEP)
        )
      )
}

// Dialogs inside the zoomed chat column undo it through --chat-zoom (main.css), so they stay at 100%.
export function chatZoomStyle(chatTextSize: number): { zoom: number; '--chat-zoom': number } {
  const zoom = chatTextSize / 100
  return { zoom, '--chat-zoom': zoom }
}
