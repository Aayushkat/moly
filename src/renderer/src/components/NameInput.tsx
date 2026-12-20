import { useState } from 'react'

export function NameInput({
  label,
  saved,
  maxLength,
  onSave
}: {
  label: string
  saved: string
  maxLength: number
  onSave: (name: string) => void
}): React.JSX.Element {
  const [draft, setDraft] = useState({ saved, name: saved })
  if (draft.saved !== saved) setDraft({ saved, name: saved })
  const save = (): void => {
    const name = draft.name.trim()
    setDraft({ saved, name: name || saved })
    if (name && name !== saved) onSave(name)
  }
  return (
    <input
      className="input w-56"
      aria-label={label}
      value={draft.name}
      maxLength={maxLength}
      onChange={(event) => setDraft({ ...draft, name: event.target.value })}
      onBlur={save}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          event.currentTarget.blur()
        }
      }}
    />
  )
}
