import { ComposerPrimitive, useAui, useAuiState } from '@assistant-ui/react'
import { ArrowUp, ImagePlus, LoaderCircle, Square, X } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { PROMPT_IMAGE_TYPES, type AgentKind } from '../../../../shared/types'
import { chipSpans, snapSelection, type TextRange } from '../../../../shared/image-chips'
import { toDataUrl } from '../../../../shared/prompt-images'
import type { DraftImage } from '../../prompt-images'
import type { ClipboardOffer } from '../../clipboard-offer'
import { t } from '../../strings/t'
import { useTextDrop } from '../../text-drop'
import { dialogOpen, isTextEntry } from '../../dom'
import {
  filterSkills,
  nameMatches,
  insertSkill,
  menuQuery,
  moveActive,
  skillOptionId,
  type MenuSkill
} from '../../skill-menu'
import { SkillMenu } from './SkillMenu'
import { ClipboardOfferRow } from './ClipboardOfferRow'
import { HiddenCharactersNotice } from './HiddenCharactersNotice'
import type { Removed } from '../../../../shared/hidden-characters'

export interface ChipActions {
  attach: (files: File[], selection: TextRange) => number | null
  attachOffer: (selection: TextRange) => number | null
  dismissOffer: () => void
  handleImagePaste: () => void
  pasteFile: (selection: () => TextRange, onInserted: (caret: number) => void) => void
  remove: (id: string) => void
  edit: (text: string) => void
  prune: (text: string) => string
  hold: (selected: string) => void
  pasteHeld: (pasted: string, selection: TextRange) => number | null
  pasteText: (pasted: string, selection: TextRange) => number | null
  dismissRemoved: () => void
}

interface ComposerProps {
  images: readonly DraftImage[]
  chips: ChipActions
  offer: ClipboardOffer | null
  removed: Removed | null
  placeholder: string
  autoFocus: boolean
  onAutoFocusHandled: () => void
  running: boolean
  onStop: () => void
  agent: AgentKind
  // The skills turned on for this session; null until Moly's skills data is read.
  skills: MenuSkill[] | null
  onOpenSkills: () => void
  children: ReactNode
}

export function Composer({
  images,
  chips,
  offer,
  removed,
  placeholder,
  autoFocus,
  onAutoFocusHandled,
  running,
  onStop,
  agent,
  skills,
  onOpenSkills,
  children
}: ComposerProps): React.JSX.Element {
  const input = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const textarea = input.current
    if (!autoFocus || !textarea) return
    if (
      !dialogOpen() &&
      (document.activeElement === textarea || !isTextEntry(document.activeElement))
    ) {
      textarea.focus({ preventScroll: true })
      textarea.setSelectionRange(textarea.value.length, textarea.value.length)
    }
    onAutoFocusHandled()
  }, [autoFocus, onAutoFocusHandled])
  const picker = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const previews = useMemo(
    () => images.map(({ image }) => (image ? toDataUrl(image) : null)),
    [images]
  )
  const text = useAuiState(({ composer }) => composer.text)
  const caretAfter = useRef<number | null>(null)
  const lastCaret = useRef(0)
  const imageCount = useRef(images.length)
  useLayoutEffect(() => {
    imageCount.current = images.length
  }, [images.length])
  const selection = (): TextRange => ({
    start: input.current?.selectionStart ?? 0,
    end: input.current?.selectionEnd ?? 0
  })
  // A text put into the box from outside moves the caret to its end; this puts it back.
  useLayoutEffect(() => {
    const textarea = input.current
    if (caretAfter.current === null || !textarea) return
    textarea.setSelectionRange(caretAfter.current, caretAfter.current)
    caretAfter.current = null
  }, [text])
  // Text the operator changed may have taken a chip away; its image goes with it.
  useEffect(() => {
    const caret = input.current?.selectionStart
    if (chips.prune(text) !== text && caret !== undefined) caretAfter.current = caret
  }, [text, chips])
  useEffect(() => {
    const textarea = input.current
    if (!textarea) return
    const keepOutOfChips = (): void => {
      if (document.activeElement !== textarea) return
      const { selectionStart: start, selectionEnd: end, value } = textarea
      const snapped = snapSelection(
        chipSpans(value, images.length),
        { start, end },
        lastCaret.current
      )
      if (snapped.start !== start || snapped.end !== end)
        textarea.setSelectionRange(snapped.start, snapped.end)
      lastCaret.current = snapped.end
    }
    document.addEventListener('selectionchange', keepOutOfChips)
    return () => document.removeEventListener('selectionchange', keepOutOfChips)
  }, [images.length])
  const placeCaret = (caret: number | null): void => {
    if (caret !== null) caretAfter.current = caret
  }
  // Text that adds nothing to the box does not render again, so a held caret would wait for the next keystroke.
  const placeInserted = (caret: number | null, range: TextRange): void => {
    if (caret !== range.start || range.start !== range.end) placeCaret(caret)
  }
  const attach = (files: File[]): void => placeCaret(chips.attach(files, selection()))
  const backToText = (): void => input.current?.focus({ preventScroll: true })
  const { dragProps, dropOffset } = useTextDrop()
  const dropText = (event: React.DragEvent): void => {
    const textarea = input.current
    const at = dropOffset(event, textarea)
    if (at === null || !textarea) return
    const range = snapSelection(
      chipSpans(textarea.value, images.length),
      { start: at, end: at },
      at
    )
    const caret = chips.pasteText(event.dataTransfer.getData('text/plain'), range)
    if (caret === null) return
    event.preventDefault()
    placeInserted(caret, range)
    backToText()
  }
  const holdSelected = (event: React.ClipboardEvent<HTMLTextAreaElement>): void => {
    const { selectionStart: start, selectionEnd: end, value } = event.currentTarget
    if (start !== end) chips.hold(value.slice(start, end))
  }
  const aui = useAui()
  const menuId = useId()
  const [dismissed, setDismissed] = useState<string | null>(null)
  const [cursor, setCursor] = useState({ query: '', index: 0 })
  if (dismissed !== null && dismissed !== text) setDismissed(null)
  const query = skills && dismissed !== text ? menuQuery(text, agent) : null
  const matches = skills && query !== null ? filterSkills(skills, query) : []
  const active = cursor.query === query ? Math.min(cursor.index, matches.length - 1) : 0
  const chosen = cursor.query === query
  const highlighted =
    matches.length && (chosen || nameMatches(matches[active], query ?? '')) ? active : -1
  const choose = (skill: MenuSkill): void => {
    aui.composer().setText(insertSkill(skill.name, agent))
    input.current?.focus()
  }
  const sendClass =
    'grid size-[26px] place-items-center rounded-md bg-fill-2 enabled:bg-accent enabled:[&_.lucide]:text-on-accent'
  return (
    <ComposerPrimitive.Root
      className={`composer relative ${dragging ? 'border-accent' : ''}`}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('Files')) {
          event.preventDefault()
          setDragging(true)
        }
      }}
      onDragLeave={(event) => {
        if (!(
          event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)
        ))
          setDragging(false)
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes('Files')) {
          dropText(event)
          return
        }
        event.preventDefault()
        setDragging(false)
        attach(Array.from(event.dataTransfer.files))
      }}
    >
      {offer && (
        <ClipboardOfferRow
          offer={offer}
          onAttach={() => {
            placeCaret(chips.attachOffer(selection()))
            backToText()
          }}
          onDismiss={() => {
            chips.dismissOffer()
            backToText()
          }}
        />
      )}
      {removed && (
        <HiddenCharactersNotice
          removed={removed}
          onDismiss={() => {
            chips.dismissRemoved()
            backToText()
          }}
        />
      )}
      {images.length > 0 && (
        <div className="flex flex-wrap gap-2 px-3 pt-2">
          {images.map((draft, index) => {
            const preview = previews[index]
            return (
              <div
                key={draft.id}
                className="relative grid size-12 place-items-center overflow-hidden rounded-md border border-line"
                title={draft.name}
              >
                {typeof preview === 'string' ? (
                  <img
                    className="size-full object-cover"
                    src={preview}
                    alt={t('images.thumbnail')}
                  />
                ) : (
                  <LoaderCircle
                    className="size-4 animate-spin"
                    aria-label={t('images.preparing')}
                  />
                )}
                <span className="num absolute bottom-0.5 left-0.5 rounded-[4px] border border-line-strong bg-control px-1 text-[11px] leading-4">
                  {t('images.number', { number: index + 1 })}
                </span>
                <button
                  type="button"
                  className="absolute top-0.5 right-0.5 grid size-4 place-items-center rounded-[4px] border border-line-strong bg-control"
                  aria-label={t('images.remove')}
                  onClick={() => chips.remove(draft.id)}
                >
                  <X className="size-3.5" />
                </button>
              </div>
            )
          })}
        </div>
      )}

      {skills && query !== null && (
        <SkillMenu
          id={menuId}
          agent={agent}
          empty={skills.length === 0}
          matches={matches}
          active={highlighted}
          onActive={(index) => setCursor({ query, index })}
          onPick={choose}
          onOpenSkills={onOpenSkills}
        />
      )}
      <ComposerPrimitive.Input
        ref={input}
        aria-autocomplete="list"
        aria-controls={matches.length ? menuId : undefined}
        aria-activedescendant={
          highlighted >= 0 ? skillOptionId(menuId, matches[highlighted].name) : undefined
        }
        aria-label={t('chat.composerLabel')}
        placeholder={placeholder}
        minRows={3}
        submitMode="enter"
        onInput={() => {
          if (offer) chips.dismissOffer()
        }}
        onPaste={(event) => {
          if (event.clipboardData.files.length) {
            event.preventDefault()
            chips.handleImagePaste()
            attach(Array.from(event.clipboardData.files))
          } else if (event.clipboardData.getData('text/uri-list').trimStart().startsWith('file:')) {
            event.preventDefault()
            chips.pasteFile(
              () =>
                snapSelection(
                  chipSpans(input.current?.value ?? '', imageCount.current),
                  selection(),
                  lastCaret.current
                ),
              (caret) => placeCaret(caret)
            )
          } else {
            const pasted = event.clipboardData.getData('text/plain')
            const range = selection()
            const caret = chips.pasteHeld(pasted, range) ?? chips.pasteText(pasted, range)
            if (caret !== null) event.preventDefault()
            placeInserted(caret, range)
          }
        }}
        {...dragProps}
        onCopy={holdSelected}
        onCut={holdSelected}
        onKeyDown={(event) => {
          if (query !== null && !event.nativeEvent.isComposing) {
            if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              setDismissed(text)
              return
            }
            if (matches.length) {
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault()
                setCursor({ query, index: moveActive(active, event.key, matches.length) })
                return
              }
              if (
                ((event.key === 'Enter' && !event.shiftKey) ||
                  (event.key === 'Tab' && !event.ctrlKey && !event.altKey && !event.metaKey)) &&
                highlighted >= 0
              ) {
                event.preventDefault()
                choose(matches[active])
                return
              }
            }
          }
          if (
            (event.key !== 'Backspace' && event.key !== 'Delete') ||
            event.nativeEvent.isComposing
          )
            return
          const { selectionStart: start, selectionEnd: end, value } = event.currentTarget
          if (start !== end) return
          const chip = chipSpans(value, images.length).find((span) =>
            event.key === 'Backspace' ? span.end === start : span.start === start
          )
          if (!chip) return
          event.preventDefault()
          caretAfter.current = chip.start
          chips.edit(value.slice(0, chip.start) + value.slice(chip.end))
        }}
      />
      <div className="flex items-center gap-0.5 px-1.5 pt-1 pb-1.5">
        <input
          ref={picker}
          type="file"
          hidden
          multiple
          accept={PROMPT_IMAGE_TYPES.join(',')}
          onChange={(event) => {
            attach(Array.from(event.currentTarget.files ?? []))
            event.currentTarget.value = ''
          }}
        />
        <button
          type="button"
          className="icon-btn"
          aria-label={t('images.attach')}
          title={t('images.attach')}
          onClick={() => picker.current?.click()}
        >
          <ImagePlus />
        </button>
        {children}
        <span className="flex-1" />
        {running && (
          <button
            type="button"
            className="icon-btn"
            aria-label={t('chat.stop')}
            title={t('chat.stop')}
            onClick={onStop}
          >
            <Square className="lucide size-3 fill-current" />
          </button>
        )}
        <ComposerPrimitive.Send
          className={sendClass}
          aria-label={t('chat.send')}
          title={t('chat.send')}
        >
          <ArrowUp className="lucide size-3.5" />
        </ComposerPrimitive.Send>
      </div>
    </ComposerPrimitive.Root>
  )
}
