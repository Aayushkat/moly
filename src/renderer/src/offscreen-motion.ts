let observer: IntersectionObserver | undefined
const watched = new Set<Element>()

function updateWindowVisibility(): void {
  document.documentElement.toggleAttribute(
    'data-window-hidden',
    document.visibilityState === 'hidden'
  )
}

export function pauseOffscreen(element: Element | null): (() => void) | undefined {
  if (!element) return
  if (!observer) {
    observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (watched.has(entry.target)) {
          entry.target.toggleAttribute('data-offscreen', !entry.isIntersecting)
        }
      }
    })
    document.addEventListener('visibilitychange', updateWindowVisibility)
    updateWindowVisibility()
  }
  watched.add(element)
  element.setAttribute('data-offscreen', '')
  observer.observe(element)
  return () => {
    observer?.unobserve(element)
    watched.delete(element)
    element.removeAttribute('data-offscreen')
    if (watched.size === 0) {
      observer?.disconnect()
      observer = undefined
      document.removeEventListener('visibilitychange', updateWindowVisibility)
      document.documentElement.removeAttribute('data-window-hidden')
    }
  }
}
