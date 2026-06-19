import { AnimatedRhythmSparkline } from '@muses/desktop'

export const Start = () => (
  <div style={{ width: 320 }}>
    <AnimatedRhythmSparkline progress={0.04} />
  </div>
)

export const Midway = () => (
  <div style={{ width: 320 }}>
    <AnimatedRhythmSparkline progress={0.48} />
  </div>
)

export const Climax = () => (
  <div style={{ width: 320 }}>
    <AnimatedRhythmSparkline progress={0.82} />
  </div>
)

export const Finished = () => (
  <div style={{ width: 320 }}>
    <AnimatedRhythmSparkline progress={1} />
  </div>
)
