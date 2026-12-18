export function TwoTabs<T extends string>({
  label,
  idPrefix,
  controls,
  options,
  value,
  onChange,
  render
}: {
  label: string
  idPrefix: string
  controls: string
  options: readonly [T, T]
  value: T
  onChange: (option: T) => void
  render: (option: T) => string
}): React.JSX.Element {
  return (
    <div className="seg" role="tablist" aria-label={label}>
      {options.map((option) => (
        <button
          key={option}
          type="button"
          role="tab"
          id={`${idPrefix}-${option}`}
          aria-controls={controls}
          aria-selected={value === option}
          tabIndex={value === option ? 0 : -1}
          onClick={() => onChange(option)}
          onKeyDown={(event) => {
            const next =
              event.key === 'Home'
                ? options[0]
                : event.key === 'End'
                  ? options[1]
                  : ['ArrowLeft', 'ArrowRight'].includes(event.key)
                    ? option === options[0]
                      ? options[1]
                      : options[0]
                    : null
            if (next !== null) {
              event.preventDefault()
              onChange(next)
              document.getElementById(`${idPrefix}-${next}`)?.focus()
            }
          }}
        >
          {render(option)}
        </button>
      ))}
    </div>
  )
}
