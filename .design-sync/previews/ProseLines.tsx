import { ProseLines } from '@muses/desktop'

const sampleLines = [
  '---',
  'chapter: 12',
  'goal: 把七号门被动过手脚从猜测钉成现场实证',
  'isGoldenOpening: false',
  'chapterTag: buildup',
  'threadRefs:',
  '  - H03',
  '  - S004',
  '---',
  '',
  '=== CHAPTER_TITLE ===',
  '七号门',
  '',
  '=== CHAPTER_CONTENT ===',
  '雨夜，排水沟的水声把林秋的脚步声盖住了一半。',
  '他贴着墙根走，每隔三步就停下来听一下更夫的铃声。',
  '七号门就在前头三丈，铁皮柜第三层，放着那张被替换的批文。',
  '他屏住呼吸，把铁皮门拉开一条缝。',
  '门里那盏油灯还亮着——有人在等他。',
  '他愣了一下，手里的匕首却没有收回来。',
  '> 「林秋，你终于来了。」',
  '那声音是从档案室深处传出来的，他听出那是宋典簿的嗓音。',
  '## 当前任务',
  '- 主角在档案室与宋典簿对峙，确认对方立场。',
  'open:',
  '- [new] 更夫换班把铜铃拧松一格 → S005',
  'advance:',
  '- H007 「胖虎借条」 → 林秋第一次想撕',
  'resolve:',
  '- H003 「杂役腰牌」 → 林秋主动摘下',
  'defer:',
  '- H009 「守拙诀来历」 → 本章不动',
  '',
  '=== CHAPTER_END ===',
]

export const ChapterStream = () => (
  <ProseLines lines={sampleLines} flaggedLines={[8, 15]} cursorOnLast />
)

export const PlanMemo = () => {
  const planLines = [
    '---',
    'chapter: 12',
    'goal: 把七号门被动过手脚从猜测钉成现场实证',
    'isGoldenOpening: false',
    'chapterTag: buildup',
    'threadRefs:',
    '  - H03',
    '  - S004',
    '---',
    '',
    '## 当前任务',
    '主角沿排水沟潜入档案室，在铁皮柜第三层找到被替换的批文底稿。',
    '',
    '## 读者此刻在等什么',
    '- 读者期待看到七号门动手脚的铁证。',
    '- 本章把猜测落成实证，让读者获得「拼图完成一块」的满足。',
  ]
  return <ProseLines lines={planLines} />
}

export const ReviserStream = () => {
  const lines = [
    '=== MODE_CONFIRMED ===',
    '逐处改稿，只动该动的地方。',
    '',
    '=== REVISED_CONTENT ===',
    '雨夜，排水沟的水声把林秋的脚步盖住了一半。',
    '他贴着墙根走，每隔三步就停下来听一下更夫的铃声。',
    '七号门就在前头三丈，铁皮柜第三层，放着那张被替换的批文。',
    '他屏住呼吸，把铁皮门拉开一条缝。',
    '',
    '=== FIXED_ISSUES ===',
    '- 修复节奏过拖。',
    '- 修复「右臂」应为「左臂」。',
    '',
    '=== REVISION_END ===',
  ]
  return <ProseLines lines={lines} flaggedLines={[4]} />
}

export const Plain = () => {
  const lines = [
    '## 引子',
    '铜牌落地，林秋在这座矿城的第一夜。',
    '',
    '矿道里没有风，只有更夫拖沓的脚步声。',
    '他在心里默念着「别回头」——这是师父交代的最后一句。',
  ]
  return <ProseLines lines={lines} />
}
