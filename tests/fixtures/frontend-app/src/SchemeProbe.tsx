export function SchemeProbe(): React.JSX.Element {
  return (
    <button
      data-testid="scheme-probe"
      onClick={(event) => {
        const rule = (declaration: string): string =>
          `@media (prefers-color-scheme: dark) { [data-testid=scheme-probe] { ${declaration} } }`
        const style = document.createElement('style')
        style.textContent = rule('outline: 3px solid red')
        document.head.append(style)
        const sheet = new CSSStyleSheet()
        sheet.insertRule(rule('color: rgb(0, 0, 255)'))
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
        event.currentTarget.textContent = String(matchMedia('(prefers-color-scheme: dark)').matches)
      }}
    >
      Probe scheme
    </button>
  )
}
