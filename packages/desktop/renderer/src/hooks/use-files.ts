import { useEffect, useState } from 'react'
import type { FileEntry } from '../../../shared/ipc-contract'
import { FILE_TREE, type FileTreeItem } from '../mock-data'

function toTreeItems(entries: FileEntry[], depth: number, active?: string): FileTreeItem[] {
  return entries.map((e) => ({
    kind: e.isDir ? 'folder' : 'file',
    name: e.name,
    depth,
    ...(active !== undefined && e.name === active ? { active: true } : {}),
  }))
}

export function useChapterFiles() {
  const [items, setItems] = useState<FileTreeItem[]>(FILE_TREE)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const top = await window.muses?.fs.listFiles('.swarm/chapters').catch(() => [])
      if (cancelled || !top || top.length === 0) return
      // Show chapter dirs at depth 0; on click we'd lazy-load children. For
      // v1 keep it flat — just list the top-level chapter folders.
      const tree = toTreeItems(top, 0)
      setItems([{ kind: 'folder', name: 'chapters/', depth: 0, open: true }, ...tree])
    })()
    return () => {
      cancelled = true
    }
  }, [])

  return items
}

export function useChapterText(chapter: number | null) {
  const [text, setText] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    if (chapter === null) {
      setText(null)
      return
    }
    void window.muses?.fs.readChapter(chapter).then((t) => {
      if (!cancelled) setText(t)
    }).catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [chapter])

  return text
}
