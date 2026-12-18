import { useState } from 'react'

// A command the author may write in place of a detected one: saved trimmed on leaving the field,
// and an emptied field saves null, which puts the detected one back.
export function CommandField({
  label,
  line,
  saved,
  placeholder,
  onSave
}: {
  label: string
  line: string
  saved: string | null
  placeholder: string
  onSave: (command: string | null) => void
}): React.JSX.Element {
  const [command, setCommand] = useState(saved ?? '')
  const save = (): void => {
    const next = command.trim() || null
    setCommand(next ?? '')
    if (next !== saved) onSave(next)
  }
  return (
    <label className="grid w-full gap-1 text-xs text-muted">
      {label}
      <input
        className="input font-mono"
        value={command}
        placeholder={placeholder}
        onChange={(event) => setCommand(event.target.value)}
        onBlur={save}
        onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
      />
      <span>{line}</span>
    </label>
  )
}
