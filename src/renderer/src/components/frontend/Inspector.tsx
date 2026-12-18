import { Fragment, useState } from 'react'
import {
  MAX_EDIT_TEXT,
  PROPERTY_CATEGORIES,
  STYLE_PROPERTIES,
  type Inspector as InspectorData,
  type StyleEdit,
  type StyleProperty
} from '../../../../shared/direct-edit'
import { useMoly } from '../../store'
import { t } from '../../strings/t'

export function Inspector({
  sessionId,
  pinNumber,
  inspector,
  act,
  inspect,
  onClose
}: {
  sessionId: string
  pinNumber: number
  inspector: InspectorData
  act: (action: Promise<unknown>) => void
  inspect: () => Promise<void>
  onClose: () => void
}): React.JSX.Element {
  const edit = useMoly((store) => store.frontendEdits[sessionId] ?? null)
  const [text, setText] = useState(inspector.text ?? '')
  // A refresh that brings other page text, as after Undo, replaces the draft; one that brings the
  // same text keeps what the user is typing.
  const [shownText, setShownText] = useState(inspector.text)
  if (shownText !== inspector.text) {
    setShownText(inspector.text)
    setText(inspector.text ?? '')
  }
  const preview = (styleEdit: StyleEdit): void =>
    act(window.moly.previewEdit(sessionId, inspector.pinId, styleEdit))
  const ours = edit?.pinId === inspector.pinId ? edit : null
  const chosen = (property: StyleProperty): string => {
    const previewed = ours?.edit
    if (previewed && previewed.property === property) return previewed.token.name
    return inspector.current[property] ?? ''
  }
  const plan = ours?.plan ?? null
  const title = t('inspector.title', { n: pinNumber })
  const status = [
    plan && (plan.ok ? plan.summary : plan.message),
    ours?.applied && t('inspector.applied', { file: ours.applied.file }),
    ours?.notice
  ].filter((line): line is string => !!line)
  return (
    <section aria-label={title} className="border-t border-line">
      <div className="sticky top-0 flex items-center gap-1.5 border-b border-line bg-bg px-2.5 py-1.5">
        {status.length > 0 ? (
          <p role="status" className="min-w-0 flex-1 text-xs text-muted">
            {status.join(' · ')}
          </p>
        ) : (
          <p className="min-w-0 flex-1 truncate text-xs text-muted">{title}</p>
        )}
        {plan?.ok && (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => act(window.moly.applyEdit(sessionId).then(inspect))}
          >
            {t('inspector.apply')}
          </button>
        )}
        {plan && !plan.ok && (
          <button
            type="button"
            className="btn"
            onClick={() => act(window.moly.sendEditToAgent(sessionId))}
          >
            {t('inspector.sendToAgent')}
          </button>
        )}
        {ours?.applied && (
          <button
            type="button"
            className="btn"
            onClick={() => act(window.moly.undoEdit(sessionId).then(inspect))}
          >
            {t('inspector.undo')}
          </button>
        )}
        <button
          type="button"
          className="btn"
          onClick={() => {
            onClose()
            act(window.moly.cancelEdit(sessionId))
          }}
        >
          {t('inspector.cancel')}
        </button>
      </div>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-1 px-2.5 py-1.5">
        {inspector.text !== null && (
          <>
            <label htmlFor="inspector-text" className="text-xs text-muted">
              {t('inspector.property.text')}
            </label>
            <input
              id="inspector-text"
              className="input"
              maxLength={MAX_EDIT_TEXT}
              title={t('inspector.textHint')}
              value={text}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') preview({ property: 'text', text })
              }}
            />
          </>
        )}
        {STYLE_PROPERTIES.map((property) => {
          const category = PROPERTY_CATEGORIES[property]
          const tokens = inspector.tokens[category]
          const id = `inspector-${property}`
          const label = t(`inspector.property.${property}`)
          return tokens.length === 0 ? (
            <Fragment key={property}>
              <span className="text-xs text-muted">{label}</span>
              <p className="text-xs text-muted">
                {t('inspector.noValues', { category: t(`inspector.category.${category}`) })}
              </p>
            </Fragment>
          ) : (
            <Fragment key={property}>
              <label htmlFor={id} className="text-xs text-muted">
                {label}
              </label>
              <select
                id={id}
                className="input"
                value={chosen(property)}
                onChange={(event) => {
                  const token = tokens.find(({ name }) => name === event.target.value)
                  if (token) preview({ property, token })
                }}
              >
                <option value="">{t('inspector.none')}</option>
                {tokens.map((token) => (
                  <option key={token.name} value={token.name}>
                    {token.name}
                  </option>
                ))}
              </select>
            </Fragment>
          )
        })}
      </div>
    </section>
  )
}
