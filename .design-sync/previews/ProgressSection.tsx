import { ProgressSection } from '@muses/desktop'

const stations = [
  { id: 'plan', label: '规划', phases: ['planning'], jump: 'planning' },
  { id: 'write', label: '写作', returnLabel: '修订', phases: ['writing', 'awaiting_writer'], jump: 'writing' },
  { id: 'gate', label: '审稿闸', phases: ['gate', 'awaiting_gate'] },
  { id: 'extract', label: '抽取', phases: ['extraction'], jump: 'extraction', postProcess: true },
] as any

const costByPhase = {
  planning: 0.0182,
  writing: 0.1347,
  gate: 0.0421,
  extraction: 0.0096,
}

export const Planning = () => (
  <div style={{ width: 320 }}>
    <ProgressSection stations={stations} currentPhase="planning" costByPhase={costByPhase} onPhaseSelect={() => {}} />
  </div>
)

export const Writing = () => (
  <div style={{ width: 320 }}>
    <ProgressSection stations={stations} currentPhase="writing" costByPhase={costByPhase} onPhaseSelect={() => {}} />
  </div>
)

export const AtGate = () => (
  <div style={{ width: 320 }}>
    <ProgressSection stations={stations} currentPhase="gate" costByPhase={costByPhase} onPhaseSelect={() => {}} />
  </div>
)

export const NoCostColumn = () => (
  <div style={{ width: 320 }}>
    <ProgressSection stations={stations} currentPhase="writing" onPhaseSelect={() => {}} />
  </div>
)

export const Idle = () => (
  <div style={{ width: 320 }}>
    <ProgressSection stations={stations} currentPhase="extraction" costByPhase={costByPhase} active={false} onPhaseSelect={() => {}} />
  </div>
)
