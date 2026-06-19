import { StageArcChart } from '@muses/desktop'

export const ChapterOpening = () => (
  <div style={{ width: 320 }}>
    <StageArcChart kind="chapter" currentPhaseIndex={0} totalPhases={3} />
  </div>
)

export const ChapterTurn = () => (
  <div style={{ width: 320 }}>
    <StageArcChart kind="chapter" currentPhaseIndex={1} totalPhases={3} />
  </div>
)

export const ChapterClose = () => (
  <div style={{ width: 320 }}>
    <StageArcChart kind="chapter" currentPhaseIndex={2} totalPhases={3} />
  </div>
)

export const BibleBootstrap = () => (
  <div style={{ width: 320 }}>
    <StageArcChart kind="bookbible-bootstrap" currentPhaseIndex={0} totalPhases={2} />
  </div>
)

export const BibleRevise = () => (
  <div style={{ width: 320 }}>
    <StageArcChart kind="bookbible-revise" currentPhaseIndex={0} totalPhases={1} />
  </div>
)
