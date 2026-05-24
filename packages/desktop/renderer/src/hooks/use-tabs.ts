import { useCallback, useState } from 'react'

export interface SessionTab {
  id: string
  title: string
}

export function useTabs(initial: SessionTab[]) {
  const [tabs, setTabs] = useState<SessionTab[]>(initial)
  const [activeId, setActiveId] = useState<string>(initial[0]?.id ?? '')

  const addTab = useCallback(() => {
    const id = `t${Date.now()}`
    setTabs((prev) => [...prev, { id, title: '新对话' }])
    setActiveId(id)
  }, [])

  const closeTab = useCallback(
    (id: string) => {
      setTabs((prev) => {
        const next = prev.filter((t) => t.id !== id)
        if (activeId === id && next.length > 0) {
          setActiveId(next[next.length - 1]!.id)
        }
        return next
      })
    },
    [activeId],
  )

  return { tabs, activeId, setActiveId, addTab, closeTab }
}
