import { CharacterForm } from '@muses/desktop'

const noop = () => {}

const data: any = {
  role: 'protagonist',
  motivation: {
    surface: '替死去的师父讨个说法',
    hidden: '其实只想逃离矿城、活下去',
  },
  weaknesses: ['一遇血光就发抖', '不会拒绝师兄'],
  blindSpots: ['不知楚昭的真实身份'],
  quirkAllowlist: ['摸铜牌', '咬下唇'],
  signatureTics: ['低头不回头'],
  voice: {
    forbiddenWords: ['卧槽'],
    catchphrases: ['别回头'],
    dialectHints: ['矿城土音'],
    sentenceLength: 'short',
    formalityLevel: 2,
  },
  growthArc: {
    initialFlaw: '怯懦',
    currentStage: '学会直面',
    milestoneChapters: [3, 12, 27],
  },
  knownInfo: ['铜牌能开矿道暗门'],
  unknownInfo: ['铜牌另有一半'],
  currentLocation: '柴山矿城 · 七号门',
  currentState: '通缉中',
  contrastDetail: '别人下矿带灯，他带铜牌。',
  legacyRoleContent: '（迁移留底）tier: protagonist / weapon: 铜牌',
}

export const Protagonist = () => (
  <div className="codex-detail-panel" style={{ width: 600 }}>
    <CharacterForm data={data} onChange={noop} />
  </div>
)
