import { SourcesSection } from '@muses/desktop'

const chapterOnly: any = [
  { kind: 'chapter', label: '第 12 章 · 七号门' },
]

const mixed: any = [
  { kind: 'chapter', label: '第 11 章 · 矿灯' },
  { kind: 'chapter', label: '第 12 章 · 七号门' },
  { kind: 'note', label: '林秋人设笔记 · 2026-04' },
  { kind: 'archive', label: '楚昭旧档 · 卷一' },
  { kind: 'style', label: '斗笠客语气风格' },
]

const lotsOfMixed: any = [
  { kind: 'chapter', label: '第 8 章 · 矿道' },
  { kind: 'chapter', label: '第 9 章 · 铜铃' },
  { kind: 'chapter', label: '第 10 章 · 寄信人' },
  { kind: 'chapter', label: '第 11 章 · 矿灯' },
  { kind: 'chapter', label: '第 12 章 · 七号门' },
  { kind: 'chapter', label: '第 13 章 · 更夫' },
  { kind: 'note', label: '林秋人设笔记' },
  { kind: 'note', label: '楚昭旧档' },
  { kind: 'archive', label: '宋典簿审词' },
  { kind: 'style', label: '斗笠客语气风格' },
]

export const Chapter = () => <SourcesSection sources={chapterOnly} />

export const Mixed = () => <SourcesSection sources={mixed} />

export const Many = () => <SourcesSection sources={lotsOfMixed} />
