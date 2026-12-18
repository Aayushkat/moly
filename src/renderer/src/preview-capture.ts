import { useLayoutEffect, useState } from 'react'
import type { PreviewCapture } from '../../shared/types'

export function usePreviewCapture(
  sessionId: string,
  covered: boolean
): {
  capture: PreviewCapture | null
  hidden: boolean
  loaded: () => void
  failed: () => void
} {
  const [state, setState] = useState<{
    sessionId: string
    covered: boolean
    capture: PreviewCapture | null
    hidden: boolean
    painted: boolean
  }>({ sessionId, covered, capture: null, hidden: false, painted: false })
  if (state.sessionId !== sessionId || state.covered !== covered) {
    setState({ sessionId, covered, capture: null, hidden: false, painted: false })
  }
  const loaded = (): void => setState((s) => ({ ...s, painted: true }))
  const failed = (): void => setState((s) => ({ ...s, capture: null, hidden: true }))
  const { painted } = state
  useLayoutEffect(() => {
    if (!painted) return
    // The image must get a renderer paint before the native view is hidden.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        setState((s) => (s.hidden ? s : { ...s, hidden: true }))
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [painted])
  useLayoutEffect(() => {
    let active = true
    const failed = (): void => {
      if (!active) return
      setState((s) => ({ ...s, capture: null, hidden: true }))
    }
    if (covered) {
      void window.moly.capturePreview(sessionId).then((image) => {
        if (!active) return
        if (image) setState({ sessionId, covered, capture: image, hidden: false, painted: false })
        else failed()
      }, failed)
    }
    return () => {
      active = false
    }
  }, [sessionId, covered])
  return {
    capture: state.capture,
    hidden: state.hidden,
    loaded,
    failed
  }
}
