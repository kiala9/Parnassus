// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { PlanBoard } from './PlanBoard'

const MINIMAL_MEMO = `---
chapter: 15
goal: 试探赵四
isGoldenOpening: false
chapterTag: buildup
threadRefs:
  - H004
---

## 当前任务
林秋主动试探赵四。

## 读者此刻在等什么
1) 读者想知道赵四到底是什么人。

## 该兑现的 / 暂不掀的
- 该兑现：H004 监视行为确认。

## 日常/过渡承担什么任务
观察窗口与压力具象化。

## 关键抉择过三连问
- 主角本章最关键的选择：主动接近赵四。

## 章尾必须发生的改变
信息维度获得关键判断。

## 本章 hook 账
open:
- [new] 王二抱怨 || 信息来源

advance:
- H004 → pressured

resolve:
- H003 → 不动

defer:
- H009 → 留后

## 不要做
1. 不要揭露赵四背景。`

afterEach(cleanup)

describe('PlanBoard', () => {
  it('renders PlanCards for a parseable planner memo', () => {
    render(
      <PlanBoard
        live={false}
        blocks={[{
          stage: 'planning',
          agent: 'planner',
          anchorId: 'stage-planning-0',
          t: 0,
          textLines: MINIMAL_MEMO.split('\n'),
          hasThinking: false,
          thinkingTokens: 0,
          running: false,
        }]}
      />,
    )
    // TBO Ship5 toto rebuild: bilingual task label, the chapter-plan header,
    // and the flat hook ledger. readerExpectation is not a toto section — it is
    // intentionally not rendered by the rebuilt card.
    expect(screen.getByText('当前任务 (Current Task)')).toBeInTheDocument()
    expect(screen.getByText(/林秋主动试探赵四/)).toBeInTheDocument()
    expect(screen.getByText(/章节规划/)).toBeInTheDocument()
    expect(screen.getByText('本章 Hook 账本')).toBeInTheDocument()
    expect(screen.queryByText('读者此刻在等什么')).not.toBeInTheDocument()
  })

  it('shows PlanSkeleton while live planner is the streaming tail', () => {
    const { container } = render(
      <PlanBoard
        live
        blocks={[{
          stage: 'planning',
          agent: 'planner',
          anchorId: 'stage-planning-0',
          t: 0,
          textLines: ['---', 'chapter: 1', '---', ''],
          hasThinking: false,
          thinkingTokens: 0,
          running: true,
        }]}
      />,
    )
    expect(container.querySelector('.tx-plan-skeleton')).toBeInTheDocument()
  })

  it('falls back to raw lines for non-parseable planner text when not streaming', () => {
    render(
      <PlanBoard
        live={false}
        blocks={[{
          stage: 'planning',
          agent: 'planner',
          anchorId: 'stage-planning-0',
          t: 0,
          textLines: ['这不是 planner memo', '第二行'],
          hasThinking: false,
          thinkingTokens: 0,
          running: false,
        }]}
      />,
    )
    expect(screen.getByText(/这不是 planner memo/)).toBeInTheDocument()
  })
})
