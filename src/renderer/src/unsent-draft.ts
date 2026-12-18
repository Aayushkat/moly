import { run, useMoly } from './store'

type Drafts = Pick<
  ReturnType<typeof useMoly.getState>,
  'drafts' | 'replyDrafts' | 'imageDrafts' | 'pinDrafts'
>

export function hasUnsentDraft({ drafts, replyDrafts, imageDrafts, pinDrafts }: Drafts): boolean {
  return (
    Object.values(drafts).some((text) => text.trim() !== '') ||
    Object.values(replyDrafts).some((text) => text.trim() !== '') ||
    Object.values(imageDrafts).some((images) => images.length > 0) ||
    Object.values(pinDrafts).some((pins) =>
      Object.values(pins).some(({ note, images }) => note.trim() !== '' || images.length > 0)
    )
  )
}

// The main process decides when the app is quiet and cannot see what is typed here. The first
// report is always sent, so a reloaded page replaces what the last one left.
export function reportUnsentDraft(): void {
  let reported: boolean | null = null
  const report = (store: Drafts): void => {
    const present = hasUnsentDraft(store)
    if (present === reported) return
    reported = present
    run(window.moly.setUnsentDraft(present))
  }
  report(useMoly.getState())
  useMoly.subscribe(report)
}
