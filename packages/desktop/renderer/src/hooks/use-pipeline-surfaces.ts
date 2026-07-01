import { useEffect, useState } from 'react'

// Ship 3 §3b/§3d — owns the two mutually-exclusive pipeline surfaces and the
// deterministic arbitration between them. A chapter run reveals the cinema
// console (the chapter-run surface); a BookBible run reveals the retained
// BookBible drawer, but ONLY when no chapter run owns the console; opening the
// console via any path (flag / routing / takeover / gate fallback) closes the
// drawer. Single-owner rule — chapter wins — so exactly one surface is ever open
// while a run is in flight: never both (double-open), never zero (the two-way
// opposing-mutex double-close race, momo review of 2769fa8b).
export function usePipelineSurfaces(chapterRunInFlight: boolean, bookbibleRunInFlight: boolean) {
  const [consoleOpen, setConsoleOpen] = useState(false)
  const [bookBibleDrawerOpen, setBookBibleDrawerOpen] = useState(false)

  // Chapter run → console, suppressing the drawer.
  useEffect(() => {
    if (chapterRunInFlight) {
      setBookBibleDrawerOpen(false)
      setConsoleOpen(true)
    }
  }, [chapterRunInFlight])

  // BookBible run → drawer, but only when no chapter run owns the console.
  useEffect(() => {
    if (bookbibleRunInFlight && !chapterRunInFlight) setBookBibleDrawerOpen(true)
  }, [bookbibleRunInFlight, chapterRunInFlight])

  // Opening the console (any path) closes the BookBible drawer — single-owner mutex.
  useEffect(() => {
    if (consoleOpen) setBookBibleDrawerOpen(false)
  }, [consoleOpen])

  return { consoleOpen, setConsoleOpen, bookBibleDrawerOpen, setBookBibleDrawerOpen }
}
