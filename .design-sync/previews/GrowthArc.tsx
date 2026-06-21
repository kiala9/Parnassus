import { GrowthArc } from '@muses/desktop'

const noop = () => {}

const arc: any = {
  initialFlaw: '怯懦、不敢回头',
  currentStage: '学会直面矿主',
  milestoneChapters: [3, 12, 27, 41],
}

export const Filled = () => (
  <div className="codex-detail-panel" style={{ width: 500 }}>
    <GrowthArc value={arc} onChange={noop} />
  </div>
)

export const Empty = () => (
  <div className="codex-detail-panel" style={{ width: 500 }}>
    <GrowthArc value={undefined} onChange={noop} />
  </div>
)
