import { useRef, type DragEvent } from 'react'

/** Drag handlers for a text field and the offset a drop lands at. Text the field itself was
 *  dragging is left to the browser, which moves it. */
export function useTextDrop(): {
  dragProps: { onDragStart: () => void; onDragEnd: () => void }
  dropOffset: (event: DragEvent, field: HTMLTextAreaElement | null) => number | null
} {
  const ownText = useRef(false)
  return {
    dragProps: {
      onDragStart: () => {
        ownText.current = true
      },
      onDragEnd: () => {
        ownText.current = false
      }
    },
    dropOffset: (event, field) => {
      const own = ownText.current
      ownText.current = false
      if (own || !field || event.target !== field) return null
      const point = document.caretPositionFromPoint(event.clientX, event.clientY)
      return point?.offsetNode === field ? point.offset : field.selectionEnd
    }
  }
}
