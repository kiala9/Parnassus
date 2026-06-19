import { OutputsSection } from '@muses/desktop'

const now = Date.now()
const make = (filename: string, sizeBytes: number, minsAgo: number) => ({
  filename,
  sizeBytes,
  mtime: now - minsAgo * 60_000,
})

const few: any[] = [
  make('ch12.md', 4280, 2),
  make('ch12.audit.json', 1240, 1),
]

const many: any[] = [
  make('ch12.md', 4280, 5),
  make('ch12.audit.json', 1240, 4),
  make('ch12.memo.yaml', 880, 3),
  make('ch12.revise.diff', 320, 3),
  make('ch12.continuity.json', 1840, 1),
  make('ch12.figma-prose.txt', 12_300, 1),
]

const heavy: any[] = [
  make('ch12.md', 28_400, 90),
  make('ch12.audit.json', 9_200, 88),
  make('ch12.continuity.json', 4_100, 87),
  make('ch12.revise.diff', 720, 86),
  make('ch12.style-anchors.json', 18_400, 84),
]

export const Few = () => <OutputsSection outputs={few} />

export const Many = () => <OutputsSection outputs={many} />

export const Heavy = () => <OutputsSection outputs={heavy} />
