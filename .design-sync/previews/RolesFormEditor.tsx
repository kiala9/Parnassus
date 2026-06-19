import { RolesFormEditor } from '@muses/desktop'

const noop = () => {}
const renderIssueCard = () => null

const singleRoleRaw = `矿城的人物设定。

---ROLE---
name: 林秋
tier: protagonist
weapon: 铜牌
背景: 柴山矿奴出身
---CONTENT---
林秋在这座矿城的第一个夜晚就拿到了那块铜牌。
他把它藏在床板下面，师父交代过——「别回头」是矿奴唯一的活路。`

const twoRolesRaw = `柴山矿城的人物设定。

---ROLE---
name: 林秋
tier: protagonist
weapon: 铜牌
背景: 柴山矿奴出身
---CONTENT---
林秋在这座矿城的第一个夜晚就拿到了那块铜牌。
他把它藏在床板下面，师父交代过——「别回头」是矿奴唯一的活路。

---ROLE---
name: 楚昭
tier: major
weapon: 旧剑
立场: 江湖散人
---CONTENT---
楚昭在卷三才正式登场。她从一开始就不是江湖人，而是被江湖裹进去的。
她在卷三末尾的河灯节第一次与林秋擦肩——林秋没注意到她，她却记住了那枚铜牌的弧光。`

const manyRolesRaw = `柴山矿城全本主要人物设定。

---ROLE---
name: 林秋
tier: protagonist
weapon: 铜牌
背景: 柴山矿奴出身
---CONTENT---
林秋在这座矿城的第一个夜晚就拿到了那块铜牌。

---ROLE---
name: 楚昭
tier: major
weapon: 旧剑
立场: 江湖散人
---CONTENT---
楚昭在卷三才正式登场，被江湖裹进去。

---ROLE---
name: 宋典簿
tier: major
阵营: 朝堂
---CONTENT---
宋典簿的真正立场到卷二才揭开。

---ROLE---
name: 更夫甲
tier: minor
---CONTENT---
更夫是七号门之变的关键棋子，本卷末退场。`

export const Single = () => (
  <RolesFormEditor
    raw={singleRoleRaw}
    onContentChange={noop}
    renderIssueCard={renderIssueCard}
  />
)

export const Two = () => (
  <RolesFormEditor
    raw={twoRolesRaw}
    onContentChange={noop}
    renderIssueCard={renderIssueCard}
  />
)

export const Many = () => (
  <RolesFormEditor
    raw={manyRolesRaw}
    onContentChange={noop}
    renderIssueCard={renderIssueCard}
  />
)

export const Empty = () => (
  <RolesFormEditor
    raw="矿城目前还没有人物设定，请先用 Architect Workshop 生成。"
    onContentChange={noop}
    renderIssueCard={renderIssueCard}
  />
)
