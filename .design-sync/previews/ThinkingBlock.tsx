import { ThinkingBlock } from '@muses/desktop'

const reasoning = `先理清这一章的节奏目标：上一章主角刚在宗门大比中暴露了灵根异象，这一章必须把悬念接住。
开场不宜直接解释异象来历——读者要的是张力，不是设定课。让长老们的反应分成两派：守旧派要封禁，少数派想拉拢。
高潮放在主角当众拒绝长老收徒，断章钩子落在神秘黑衣人出现的瞬间。这样既推进了主线，又埋下新势力的伏笔。`

export const Streaming = () => (
  <div style={{ width: 360 }}>
    <ThinkingBlock text={reasoning} defaultExpanded streaming />
  </div>
)

export const Done = () => (
  <div style={{ width: 360 }}>
    <ThinkingBlock text={reasoning} defaultExpanded={false} streaming={false} />
  </div>
)

export const ExpandedDone = () => (
  <div style={{ width: 360 }}>
    <ThinkingBlock text={reasoning} defaultExpanded streaming={false} />
  </div>
)

export const Short = () => (
  <div style={{ width: 360 }}>
    <ThinkingBlock text="这一段过渡平稳，保留原稿即可。" defaultExpanded streaming={false} />
  </div>
)
