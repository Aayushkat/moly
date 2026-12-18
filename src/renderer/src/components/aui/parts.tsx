import { Disclosure } from '../Disclosure'
import { useAui, useAuiState } from '@assistant-ui/react'
import type {
  FileMessagePartProps,
  ImageMessagePartProps,
  ReasoningMessagePartProps,
  TextMessagePartProps,
  ToolCallMessagePartProps
} from '@assistant-ui/react'
import { Check, FileText } from 'lucide-react'
import { firstOutputLine } from '../../../../shared/tool-output'
import { STEPS_TOOL_NAME, type StepsArgs, type ToolArgs } from '../../chat-thread'
import { toolGlyph } from '../../glyphs'
import { ZoomableImage } from './ZoomableImage'
import { ImageChip } from './ImageChip'
import { placingChips } from '../../../../shared/image-chips'
import { t } from '../../strings/t'
import { StatusGlyph } from '../StatusGlyph'
import { LinkedText } from '../TaskLinks'
import { ToolSteps } from './ToolSteps'
import { MarkdownTextPart } from './markdown'
import { CopyText } from './CopyText'
import { copyRevealClasses } from './copy-reveal'

export function AssistantTextPart({ text }: TextMessagePartProps): React.JSX.Element {
  const { query } = useAui().part
  if (query?.type !== 'index') throw new Error('Assistant text part requires an index query')
  const index = query.index
  const hasLaterText = useAuiState(
    (state) =>
      state.message.content.findLastIndex((part) => part.type === 'text' && part.text !== '') >
      index
  )
  if (!hasLaterText) return <MarkdownTextPart />
  return (
    <div className="group/piece relative">
      <MarkdownTextPart />
      <div
        className={`absolute left-0 top-full -ml-1.5 pointer-events-none group-hover/piece:pointer-events-auto group-has-[:focus-visible]/piece:pointer-events-auto ${copyRevealClasses.piece}`}
      >
        <CopyText text={text} />
      </div>
    </div>
  )
}

export function TextPart({ text }: TextMessagePartProps): React.JSX.Element {
  return <p className="leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</p>
}

// The operator's text: each chip in it opens the image it names.
export function UserTextPart({ text }: TextMessagePartProps): React.JSX.Element {
  const content = useAuiState((state) => state.message.content)
  const images = content.flatMap((part) => (part.type === 'image' ? [part.image] : []))
  const nodes: React.ReactNode[] = []
  let at = 0
  for (const { start, end, number } of placingChips(text, images.length)) {
    nodes.push(
      <LinkedText key={`text-${at}`} text={text.slice(at, start)} />,
      <ImageChip key={start} number={number} src={images[number - 1]} />
    )
    at = end
  }
  nodes.push(<LinkedText key={`text-${at}`} text={text.slice(at)} />)
  return <p className="leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]">{nodes}</p>
}

export function ReasoningPart({
  text
}: Pick<ReasoningMessagePartProps, 'text'>): React.JSX.Element {
  return (
    <Disclosure label={t('chat.thinking')}>
      <p className="mt-1.5 border-l border-line-strong pl-2.5 text-xs whitespace-pre-wrap text-muted">
        {text}
      </p>
    </Disclosure>
  )
}

export function ImagePart({ image }: ImageMessagePartProps): React.JSX.Element {
  return <ZoomableImage src={image} className="max-h-80 max-w-full rounded-md border border-line" />
}

export function ThumbnailPart({ image }: Pick<ImageMessagePartProps, 'image'>): React.JSX.Element {
  return (
    <ZoomableImage
      src={image}
      className="max-h-[150px] max-w-[248px] rounded-md border border-line"
    />
  )
}

export function FilePart({ filename, mimeType }: FileMessagePartProps): React.JSX.Element {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted">
      <FileText className="lucide size-3.5" />
      <span className="num">{filename ?? mimeType}</span>
    </span>
  )
}

function isToolArgs(value: unknown): value is ToolArgs {
  return typeof value === 'object' && value !== null && 'title' in value && 'status' in value
}

export function ToolPart({
  toolName,
  args,
  result
}: ToolCallMessagePartProps): React.JSX.Element | null {
  const details: unknown = args
  if (toolName === STEPS_TOOL_NAME) return <ToolSteps {...(details as StepsArgs)} />
  if (!isToolArgs(details)) return null
  return <ToolRow details={details} result={result} />
}

export function ToolRow({
  details,
  result
}: {
  details: ToolArgs
  result?: unknown
}): React.JSX.Element {
  const output = typeof result === 'string' ? firstOutputLine(result) : ''
  return (
    <div className="grid h-[26px] grid-cols-[14px_minmax(0,auto)_minmax(0,1fr)] items-center gap-x-2 text-xs text-muted">
      {details.status === 'completed' ? (
        <Check className="lucide size-3.5" />
      ) : (
        <StatusGlyph state={toolGlyph(details.status)} />
      )}
      <b className="truncate font-medium text-fg-2">{details.title}</b>
      <span
        className="num truncate text-[11px]"
        title={typeof result === 'string' ? result : undefined}
      >
        {output}
      </span>
    </div>
  )
}
