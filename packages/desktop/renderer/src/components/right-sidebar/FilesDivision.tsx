import { IconFileText, IconFolder } from '../icons'
import { useChapterFiles } from '../../hooks/use-files'

export function FilesDivision() {
  const files = useChapterFiles()
  return (
    <ul className="rs-files">
      {files.map((it, i) => (
        <li
          key={i}
          className={`rs-file-item${it.active ? ' rs-file-active' : ''}`}
          style={{ paddingLeft: `${14 + it.depth * 14}px` }}
        >
          {it.kind === 'folder' ? <IconFolder size={12} /> : <IconFileText size={11} />}
          <span>{it.name}</span>
        </li>
      ))}
    </ul>
  )
}
