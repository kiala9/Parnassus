import { useRef, useEffect } from 'react'

const BLOB_VAR_NAMES = ['--kb-blob-1', '--kb-blob-2', '--kb-blob-3'] as const
const FALLBACK_BLOB_COLOR = '#e17068'

export function KanbanAmbient() {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const root = ref.current
    if (!root) return
    const blobs = root.querySelectorAll<HTMLElement>('.ow-kb-blob')

    const palette = (): string[] => {
      const style = getComputedStyle(document.documentElement)
      const blobColors = BLOB_VAR_NAMES
        .map((name) => style.getPropertyValue(name).trim())
        .filter((value): value is string => value.length > 0)
      if (blobColors.length > 0) return blobColors
      const brand = style.getPropertyValue('--brand').trim()
      return brand ? [brand] : []
    }

    const pick = (): string => {
      const colors = palette()
      if (colors.length === 0) return FALLBACK_BLOB_COLOR
      const index = Math.floor(Math.random() * colors.length)
      return colors[index] ?? FALLBACK_BLOB_COLOR
    }

    const apply = (el: HTMLElement): void => {
      el.style.background = pick()
    }

    const cleanups: Array<() => void> = []
    blobs.forEach((b) => {
      apply(b)
      const onIter = (): void => {
        apply(b)
      }
      b.addEventListener('animationiteration', onIter)
      cleanups.push(() => b.removeEventListener('animationiteration', onIter))
    })

    return () => {
      for (const fn of cleanups) fn()
    }
  }, [])

  return (
    <div className="ow-kb-ambient" aria-hidden="true" ref={ref}>
      <span className="ow-kb-blob b1" />
      <span className="ow-kb-blob b2" />
      <span className="ow-kb-blob b3" />
      <span className="ow-kb-blob b4" />
      <span className="ow-kb-blob b5" />
    </div>
  )
}
