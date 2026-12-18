import { Fragment, useMemo, useState } from 'react'
import { SlidersHorizontal, X } from 'lucide-react'
import {
  MAX_NOTE_CHARS,
  pinElements,
  type ElementInfo,
  type Located,
  type PinView
} from '../../../../shared/frontend-mode'
import { toDataUrl } from '../../../../shared/prompt-images'
import { attachPinImages, removePinImage, setPinNote, useMoly } from '../../store'
import { plural, t } from '../../strings/t'

function elementLabel({ tag, classes }: ElementInfo): string {
  return classes.length > 0 ? `${tag}.${classes[0]}` : tag
}

function originLabels({ shared, producerCount }: Located): string[] {
  const labels: string[] = []
  if (shared === 'unknown') labels.push(t('frontend.sharedUnknown'))
  else if (shared) labels.push(t('frontend.sharedComponent', shared))
  if (producerCount > 1) labels.push(plural('frontend.producers', producerCount))
  return labels
}

function SourceLine({ located }: { located: Located }): React.JSX.Element {
  const { source, note } = located
  const place = source && `${source.file}:${source.line}`
  const unverified = source && !source.verified ? ` ${t('frontend.unverified')}` : ''
  const lead = (place ?? note ?? t('frontend.findingSource')) + unverified
  const labels = originLabels(located)
  return (
    <p className="truncate text-[11px] text-muted" title={[lead, ...labels].join(' · ')}>
      {place ? <span className="num">{place}</span> : lead}
      {place && unverified}
      {labels.map((label) => (
        <Fragment key={label}>
          <span className="sep">{'·'}</span>
          {label}
        </Fragment>
      ))}
    </p>
  )
}

function PinBody({ pin }: { pin: PinView }): React.JSX.Element {
  const { target } = pin
  if (target.kind === 'element')
    return (
      <>
        {target.elements.map(({ element, located }, index) => (
          <div key={index} className="min-w-0">
            <div className="flex min-w-0 items-baseline gap-2 text-xs">
              <code className="num flex-none text-fg">{elementLabel(element)}</code>
              <code className="num truncate text-[11px] text-muted">{element.selector}</code>
            </div>
            <SourceLine located={located} />
          </div>
        ))}
      </>
    )
  if (target.kind === 'area')
    return (
      <>
        <p className="num truncate text-xs text-fg">
          {t('frontend.areaRow', {
            element: target.container.element.tag,
            summary: target.summary.join(', ')
          })}
        </p>
        <SourceLine located={target.container.located} />
      </>
    )
  return (
    <>
      <p
        className="num truncate text-xs text-fg"
        title={[
          ...(target.component
            ? [t('frontend.pageComponent', { component: target.component })]
            : []),
          ...target.tree
        ].join('\n')}
      >
        {t('frontend.pageRow', { route: target.route, title: target.title })}
      </p>
      {pinElements(target).map(({ located }, index) => (
        <SourceLine key={index} located={located} />
      ))}
    </>
  )
}

function Chips({ pin }: { pin: PinView }): React.JSX.Element | null {
  const chips: string[] = []
  if (pin.crop)
    chips.push(pin.target.kind === 'page' ? t('frontend.snapshotChip') : t('frontend.cropChip'))
  if (pin.drawings > 0) chips.push(t('frontend.drawingsChip', { count: pin.drawings }))
  if (!pin.onPage) chips.push(t('frontend.notOnPage'))
  if (chips.length === 0) return null
  return (
    <span className="flex-none text-xs text-muted">
      {chips.map((chip, index) => (
        <Fragment key={chip}>
          {index > 0 && <span className="sep">{'·'}</span>}
          {chip}
        </Fragment>
      ))}
    </span>
  )
}

function PinNote({
  sessionId,
  pin,
  act
}: {
  sessionId: string
  pin: PinView
  act: (action: Promise<unknown>) => void
}): React.JSX.Element {
  const draft = useMoly((store) => store.pinDrafts[sessionId]?.[pin.id])
  const locked = useMoly((store) => store.sendingPins[sessionId] === true)
  const images = useMemo(() => draft?.images ?? [], [draft])
  const previews = useMemo(() => images.map(({ image }) => toDataUrl(image)), [images])
  const [dragging, setDragging] = useState(false)
  const attach = (files: File[]): void => act(attachPinImages(sessionId, pin.id, files))
  return (
    <div
      className={`mt-1 rounded-md border transition-colors duration-[140ms] ${locked ? 'pointer-events-none opacity-50' : 'focus-within:border-accent focus-within:ring-3 focus-within:ring-sel'} ${dragging ? 'border-accent' : 'border-line-strong'}`}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        setDragging(false)
        attach(Array.from(event.dataTransfer.files))
      }}
    >
      <textarea
        rows={1}
        maxLength={MAX_NOTE_CHARS}
        aria-label={t('frontend.note', { n: pin.n })}
        placeholder={t('frontend.notePlaceholder')}
        className="block max-h-24 w-full resize-none bg-transparent px-2 py-1 text-xs text-fg outline-none [field-sizing:content] placeholder:text-muted"
        value={draft?.note ?? ''}
        readOnly={locked}
        onChange={(event) => setPinNote(sessionId, pin.id, event.target.value)}
        onPaste={(event) => {
          if (event.clipboardData.files.length === 0) return
          event.preventDefault()
          attach(Array.from(event.clipboardData.files))
        }}
      />
      {images.length > 0 && (
        <div className="flex flex-wrap gap-2 px-2 pb-1.5">
          {images.map(({ id, name }, index) => (
            <div
              key={id}
              className="relative size-12 overflow-hidden rounded-md border border-line"
              title={name}
            >
              <img
                className="size-full object-cover"
                src={previews[index]}
                alt={t('images.thumbnail')}
              />
              <button
                type="button"
                className="absolute top-0.5 right-0.5 grid size-4 place-items-center rounded-[4px] border border-line-strong bg-control"
                aria-label={t('images.remove')}
                disabled={locked}
                onClick={() => removePinImage(sessionId, pin.id, id)}
              >
                <X className="size-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export function PinRow({
  sessionId,
  pin,
  active,
  receiving,
  act,
  onEdit
}: {
  sessionId: string
  pin: PinView
  active: boolean
  receiving: boolean
  act: (action: Promise<unknown>) => void
  // Only a pin of one element can be edited directly.
  onEdit: (() => void) | null
}): React.JSX.Element {
  return (
    <li
      aria-label={t('frontend.pin', { n: pin.n })}
      className={`group flex items-start gap-2 py-1 pr-1.5 pl-2.5 hover:bg-fill ${receiving ? 'bg-sel' : ''}`}
    >
      <button
        type="button"
        className="num w-5 flex-none text-left text-xs font-semibold text-fg-2 aria-pressed:text-fg"
        aria-pressed={active}
        title={t('frontend.drawOnPin', { n: pin.n })}
        onClick={() => act(window.moly.setActivePin(sessionId, active ? null : pin.id))}
      >
        {pin.n}
      </button>
      <div className="min-w-0 flex-1">
        <PinBody pin={pin} />
        <PinNote sessionId={sessionId} pin={pin} act={act} />
      </div>
      <Chips pin={pin} />
      {onEdit && (
        <button
          type="button"
          className="icon-btn opacity-0 transition-opacity duration-[140ms] group-focus-within:opacity-100 group-hover:opacity-100"
          aria-label={t('inspector.edit', { n: pin.n })}
          title={t('inspector.edit', { n: pin.n })}
          onClick={onEdit}
        >
          <SlidersHorizontal className="lucide size-3.5" />
        </button>
      )}
      <button
        type="button"
        className="icon-btn opacity-0 transition-opacity duration-[140ms] group-focus-within:opacity-100 group-hover:opacity-100"
        aria-label={t('frontend.removePin', { n: pin.n })}
        title={t('frontend.removePin', { n: pin.n })}
        onClick={() => act(window.moly.removePin(sessionId, pin.id))}
      >
        <X className="lucide size-3.5" />
      </button>
    </li>
  )
}
