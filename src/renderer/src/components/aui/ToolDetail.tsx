import { Fragment } from 'react'
import { molyScriptTool } from '../../../../shared/moly-scripts'
import type { ToolArgs } from '../../chat-thread'
import { currentLanguage, t } from '../../strings/t'
import { resultText, toolFields } from '../../tool-title'

function display(value: unknown): string {
  return typeof value === 'string' ? value : (JSON.stringify(value, null, 2) ?? '')
}

export function ToolDetail({
  details,
  rawName,
  result,
  names
}: {
  details: ToolArgs
  rawName: string
  result: unknown
  names: Record<string, string>
}): React.JSX.Element {
  const count = details.count ?? 0
  const fields = molyScriptTool({ title: rawName })
    ? []
    : toolFields(details.input, names, currentLanguage())
  return (
    <dl className="tool-detail">
      {count > 1 && (
        <>
          <dt>{t('chat.toolCalls')}</dt>
          <dd>{t('chat.toolLastCall', { count })}</dd>
        </>
      )}
      {fields.map(([label, value], index) => (
        <Fragment key={index}>
          <dt>{label}</dt>
          <dd>
            <pre>{display(value)}</pre>
          </dd>
        </Fragment>
      ))}
      <dt>{t(details.status === 'failed' ? 'chat.toolError' : 'chat.toolResult')}</dt>
      <dd>
        <pre>
          {(details.status === 'failed'
            ? resultText(result) || display(result)
            : display(result)) ||
            t(details.status === 'failed' ? 'chat.toolTitles.failed' : 'chat.toolNoResult')}
        </pre>
      </dd>
      <dt>{t('chat.toolRawName')}</dt>
      <dd className="tool-detail-name">{rawName}</dd>
    </dl>
  )
}
