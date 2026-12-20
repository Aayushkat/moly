import { Ban, LoaderCircle, Rewind, type LucideIcon } from 'lucide-react'
import type { RewindNote } from '../../reply-rewind'
import { t } from '../../strings/t'

export interface NoteView {
  Icon: LucideIcon
  spin: boolean
  text: string
}

export function noteView(note: RewindNote): NoteView {
  switch (note.kind) {
    case 'running':
      return { Icon: LoaderCircle, spin: true, text: t('rewind.running') }
    case 'busy':
      return {
        Icon: LoaderCircle,
        spin: true,
        text: t('rewind.busy', { chats: note.chats.join(', ') })
      }
    case 'undone':
      return { Icon: Rewind, spin: false, text: t('rewind.undone') }
    case 'noPoint':
      return {
        Icon: Ban,
        spin: false,
        text:
          note.reason.why === 'failed'
            ? t('rewind.noPointFailed', { reason: note.reason.message })
            : note.reason.why === 'dropped'
              ? t('rewind.noPointDropped', { count: note.reason.kept })
              : t('rewind.noPointNone')
      }
  }
}
