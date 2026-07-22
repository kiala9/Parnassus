import { useEffect, useState } from 'react'

// Chapter Console is the sole auto-opened global pipeline surface.
// BookBible runs surface only inside ArchitectWorkshop (run cluster / recovery
// overlay) — they must not open PipelineRunDrawer or crowd the Canvas.
export function usePipelineSurfaces(chapterRunInFlight: boolean) {
  const [consoleOpen, setConsoleOpen] = useState(false)

  useEffect(() => {
    if (chapterRunInFlight) {
      setConsoleOpen(true)
    }
  }, [chapterRunInFlight])

  return { consoleOpen, setConsoleOpen }
}
