import { useEffect, useRef } from 'react'

export interface PanUpdate {
  readonly panning: boolean
  readonly scrollLeft: number
}

// Pure function: given the pointer-down anchor (startX, startScrollLeft),
// the current pointer clientX, and a movement threshold, return whether
// the gesture has crossed into panning territory and the target scrollLeft.
// Only horizontal movement is considered; the caller never touches scrollTop.
// dx = clientX - startX; scrollLeft follows the inverse of dx (drag right →
// scroll left), so the content tracks the pointer as if grabbed.
export function panUpdate(
  startX: number,
  startScrollLeft: number,
  clientX: number,
  threshold: number,
): PanUpdate {
  const dx = clientX - startX
  return { panning: Math.abs(dx) >= threshold, scrollLeft: startScrollLeft - dx }
}

// Horizontal drag-to-pan hook. Attaches pointerdown/move/up/cancel to the
// ref's current element. On pointerdown it captures the pointer and records
// the start position + scrollLeft. On move it calls panUpdate; once the
// threshold is crossed it flips a `panning` class and updates scrollLeft
// (scrollTop is never touched). On pointerup/cancel, if a pan actually
// happened, it installs a one-shot capture-phase click suppressor so the
// trailing click (which the browser fires after a drag on the same target)
// does not get mistaken for a card click. Cleanup removes all listeners.
export function usePointerPan(ref: React.RefObject<HTMLDivElement | null>): void {
  const stateRef = useRef<{
    startX: number
    startScrollLeft: number
    panned: boolean
    pointerId: number | null
  } | null>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return

    const onPointerDown = (e: PointerEvent) => {
      // Only primary button (left) initiates a pan. Do NOT capture the
      // pointer here: capturing on every pointerdown hijacks clicks on
      // buttons/cards inside the scroll container (they'd never receive
      // their pointerup/click). Capture is deferred to the first actual
      // pan frame below, so a plain click is left completely untouched.
      if (e.button !== 0) return
      stateRef.current = {
        startX: e.clientX,
        startScrollLeft: el.scrollLeft,
        panned: false,
        pointerId: e.pointerId,
      }
    }

    const onPointerMove = (e: PointerEvent) => {
      const state = stateRef.current
      if (!state || state.pointerId !== e.pointerId) return
      const { panning, scrollLeft } = panUpdate(state.startX, state.startScrollLeft, e.clientX, 6)
      if (panning) {
        if (!state.panned) {
          // First frame of a real pan: NOW capture the pointer (so the
          // drag survives leaving the element) and flag for click
          // suppression on release. A plain click never crosses the
          // threshold, so it never gets here and child buttons keep working.
          state.panned = true
          el.classList.add('panning')
          try {
            el.setPointerCapture(e.pointerId)
          } catch {
            // Pointer no longer active; the pan just won't survive a leave.
          }
        }
        el.scrollLeft = scrollLeft
      }
    }

    const endPan = (e: PointerEvent) => {
      const state = stateRef.current
      if (!state || state.pointerId !== e.pointerId) return
      if (state.panned) {
        // Swallow the trailing click so a drag doesn't open a card.
        const suppress = (clickEvent: Event) => {
          clickEvent.stopPropagation()
          clickEvent.preventDefault()
        }
        el.addEventListener('click', suppress, { capture: true, once: true })
      }
      el.classList.remove('panning')
      try {
        el.releasePointerCapture(e.pointerId)
      } catch {
        // Already released or lost; safe to ignore.
      }
      stateRef.current = null
    }

    el.addEventListener('pointerdown', onPointerDown)
    el.addEventListener('pointermove', onPointerMove)
    el.addEventListener('pointerup', endPan)
    el.addEventListener('pointercancel', endPan)

    return () => {
      el.removeEventListener('pointerdown', onPointerDown)
      el.removeEventListener('pointermove', onPointerMove)
      el.removeEventListener('pointerup', endPan)
      el.removeEventListener('pointercancel', endPan)
      el.classList.remove('panning')
    }
  }, [ref])
}
